import {
  checkClaims, evaluateQuotes, finalizeBlockers, formatInr, landedCost, lineGstRate, Quote, Recommendation, Requirement,
} from '@findmydeal/core';
import { haversineKm, Maps, PlaceCandidate, stateCodeFor } from '../adapters/maps';
import { SpeechToText, Transcription } from '../adapters/speech';
import { WebSearch } from '../adapters/webSearch';
import { GatewayInbound, Messenger } from '../adapters/whatsapp';
import { AppError } from '../errors';
import {
  ChecklistForExtraction, countsFor, draftMessage, extractDocument, extractHsn, extractMerchants, extractQuote, extractRequest, extractResearch, groundHsn, groundMerchants, groundResearch, LineForQuote, QuoteExtraction, SearchResult,
} from '../interpretation/extractors';
import { ContentPart, ExtractResult, StructuredLlm } from '../interpretation/llm';
import { agreementHash, describePayment, renderAgreement } from '../planning/agreement';
import { chatActionOf, chatFacts, chatTemplate, nextChatStep } from '../planning/chat';
import { estimateFreight } from '../planning/freight';
import { nextNegotiationAction, NegotiationAction } from '../planning/negotiation';
import { checkOtp, generateOtp, generateToken, OTP_TTL_MS, otpHash, tokenHash } from '../planning/otp';
import { advanceAmount, upiPaymentLink } from '../planning/upi';
import { CaseService } from '../session/caseService';
import { AI_CHAT_COMPONENT, CaseState, claimsForCurrentQuote, currentQuotes, specAttributes } from '../session/caseState';
import { Actor, BuyerProfile, CaseDealer, CaseEvent, Mandate } from '../session/events';
import { CaseRepository } from '../session/ports';
import { nextStep, NextStep, quantityFromAnswer } from '../validation/clarification';
import { assembleQuote, claimsFromCall } from '../validation/quoteAssembly';

export interface Integrations {
  readonly llm: StructuredLlm;
  readonly search: WebSearch;
  readonly maps: Maps;
  readonly messenger: Messenger;
  readonly speech: SpeechToText;
  /** Merchant directory shown with every dealer search; null when not configured. */
  readonly directory?: () => Promise<readonly DirectoryMerchant[] | null>;
}

export interface Limits {
  readonly llmTokenBudgetPerCase: number;
  /** Public web app URL for dealer links; resolved lazily (SSM) to avoid a deploy-time cycle. */
  readonly appBaseUrl: () => Promise<string>;
}

/** Web results per research query; two queries per item. */
export const RESEARCH_RESULTS_PER_QUERY = 5;
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
/**
 * Quote requests per approval. Messages are paced a few seconds apart by the WhatsApp gateway and
 * sent within one API call (29 s limit).
 */
export const MAX_DEALERS_PER_SEND = 5;
/** Web dealer search: one query per item, at most this many items, and results per query (Tavily cost and latency). */
export const MAX_WEB_DEALER_QUERIES = 2;
export const WEB_DEALER_RESULTS_PER_QUERY = 8;
/** The AI WhatsApp chat acts as this system actor, only for dealers whose chat the buyer started. */
const AI_CHAT_ACTOR: Actor = { kind: 'system', component: AI_CHAT_COMPONENT };

export interface DirectoryMerchant { readonly name: string; readonly phoneE164: string; readonly channel: 'whatsapp' | 'call'; readonly area: string | null }
/** A shop location farther than this from the typed city is treated as a wrong device location (city limits plus suburbs). */
export const MAX_SHOP_KM_FROM_CITY = 75;

export interface CaseView {
  readonly state: CaseState;
  readonly next: NextStep;
  readonly specs: Record<string, ReturnType<typeof specAttributes>>;
  readonly evaluation: EvaluationView | null;
}

export interface EvaluationView {
  readonly recommendation: Recommendation;
  readonly blockers: Record<string, ReturnType<typeof finalizeBlockers>>;
  readonly claimChecks: Record<string, ReturnType<typeof checkClaims>>;
  /** Quotes whose unknown freight was replaced by a labelled estimate for comparison only. */
  readonly freightEstimates: Record<string, { amountPaise: number; basis: string }>;
  /** Why an estimate could not be made, per quote. */
  readonly freightEstimateErrors: Record<string, string>;
}

type Ev = CaseEvent;

/**
 * Application service: orchestrates session, interpretation, validation, planning and adapters.
 * Every outbound action (message, call, agreement, payment link) requires a buyer call to a
 * method named for that action; nothing is sent implicitly.
 */
export class ProcurementService {
  constructor(
    private readonly cases: CaseService,
    private readonly repo: CaseRepository,
    private readonly x: Integrations,
    private readonly limits: Limits,
  ) {}

  // ---------- Case ----------

  async open(actor: Actor, buyer: BuyerProfile): Promise<CaseState> {
    if (buyer.location) await this.checkShopLocation(buyer, buyer.location);
    return this.cases.open(actor, buyer);
  }

  /** Map search for the buyer's shop or delivery address; the buyer confirms the result before using it. */
  async findPlace(query: string): Promise<{ lat: number; lng: number; label: string }> {
    // OpenStreetMap often misses full Indian addresses ("Navghar, Vasai East, Vasai"); drop leading parts until
    // a place matches. The returned label names what was found, so a coarser match is visible to the buyer.
    const parts = query.split(',').map((p) => p.trim()).filter(Boolean);
    let hit: { lat: number; lng: number; label: string } | null = null;
    for (let i = 0; i < parts.length && !hit; i++) hit = await this.x.maps.geocode(parts.slice(i).join(', '));
    if (!hit) throw new AppError('VALIDATION', `Could not find "${query}" on the map`, 'Add the area or a landmark and the city, e.g. "Vasai West, Palghar"');
    return hit;
  }

  /**
   * Laptop browsers often guess location from the network and can be hundreds of km off (a Mumbai
   * shop was placed in Bengaluru). A location outside the chosen GST state, or far from the typed
   * city, is rejected instead of being used for dealer search and freight.
   */
  private async checkShopLocation(buyer: BuyerProfile, at: { lat: number; lng: number }): Promise<void> {
    let stateName: string | null;
    let city: { lat: number; lng: number; label: string } | null;
    try {
      [stateName, city] = await Promise.all([this.x.maps.stateAt(at), this.x.maps.geocode(`${buyer.city}, India`)]);
    } catch (e) {
      throw new AppError('EXTERNAL_API', `Could not check the shop location on the map: ${(e as Error).message}`, 'Try again, or start without a location');
    }
    const code = stateCodeFor(stateName);
    if (code && code !== buyer.stateCode) {
      throw new AppError('VALIDATION', `The shop location is in ${stateName}, not in the state you chose`, 'Find your shop by address instead, or start without a location');
    }
    if (city) {
      const km = haversineKm(at, city);
      if (km > MAX_SHOP_KM_FROM_CITY) throw new AppError('VALIDATION', `The shop location is ${Math.round(km)} km from ${buyer.city}`, 'Find your shop by address instead, or start without a location');
    }
  }

  async view(caseId: string, actor: Actor): Promise<CaseView> {
    const state = await this.cases.get(caseId, actor);
    const specs = Object.fromEntries(state.lineOrder.map((id) => [id, specAttributes(state.lines[id])]));
    const evaluation = state.requirement && currentQuotes(state).length ? await this.evaluate(state) : null;
    return { state, next: nextStep(state), specs, evaluation };
  }

  /** Evidence content for the buyer: text inline, binary as base64. Integrity is checked against the recorded hash. */
  async evidence(caseId: string, actor: Actor, evidenceId: string): Promise<{ evidence: CaseState['evidence'][string]; text: string | null; base64: string | null }> {
    const state = await this.cases.get(caseId, actor);
    const ev = state.evidence[evidenceId];
    if (!ev) throw new AppError('NOT_FOUND', 'Evidence not found', 'Choose an evidence item from the case');
    const body = await this.cases.readEvidence(state, evidenceId);
    const isText = ev.mimeType?.startsWith('text/') ?? false;
    return { evidence: ev, text: isText ? new TextDecoder().decode(body) : null, base64: isText ? null : Buffer.from(body).toString('base64') };
  }

  cancel(caseId: string, actor: Actor, reason: string): Promise<CaseState> {
    return this.cases.dispatch(caseId, actor, [{ type: 'case.cancelled', reason }]);
  }

  // ---------- Phase 1: requirement intelligence ----------

  speechAvailable(): Promise<boolean> {
    return this.x.speech.available();
  }

  transcribe(audio: Uint8Array, mimeType: string, languageCode: string | null): Promise<Transcription> {
    return this.x.speech.transcribe(audio, mimeType, languageCode);
  }

  async captureRequest(caseId: string, actor: Actor, transcript: string, language: string): Promise<CaseState> {
    const text = transcript.trim();
    if (!text) throw new AppError('VALIDATION', 'The request is empty', 'Say or type what you need to buy');
    const state = await this.cases.get(caseId, actor);
    this.checkBudget(state);
    const ev = await this.cases.storeTextEvidence(caseId, 'transcript', 'Buyer request', text);
    const r = await extractRequest(this.x.llm, text);
    const used = this.usage('request extraction', r);
    if (!r.value.items.length) {
      await this.cases.dispatch(caseId, actor, [ev, { type: 'request.captured', transcript: text, language, evidenceId: ev.evidence.evidenceId }, used]);
      throw new AppError('VALIDATION', 'I could not find an item to buy in that request', `Name the item, for example "300 door hinges". ${r.value.unclear.join(' ')}`.trim());
    }
    const items = r.value.items.map((it, i) => {
      const c = countsFor(text, it.quote, it.usage?.quote ?? null);
      return {
        lineId: `L${i + 1}`,
        itemName: it.itemName,
        searchQuery: it.searchQuery,
        quote: it.quote,
        quantity: c.quantity,
        usage: it.usage ? { text: it.usage.text, unitsCount: c.unitsCount, quote: it.usage.quote } : null,
      };
    });
    return this.cases.dispatch(caseId, actor, [
      ev,
      { type: 'request.captured', transcript: text, language, evidenceId: ev.evidence.evidenceId },
      { type: 'items.extracted', items, evidenceIds: [ev.evidence.evidenceId] },
      used,
    ]);
  }

  /** Researches which specifications define an item, keeping only specs with verbatim web evidence. */
  async researchLine(caseId: string, actor: Actor, lineId: string): Promise<{ state: CaseState; dropped: number }> {
    const state = await this.cases.get(caseId, actor);
    this.checkBudget(state);
    const line = state.lines[lineId];
    if (!line) throw new AppError('NOT_FOUND', `Unknown item ${lineId}`, 'Refresh the case');
    const queries = [`${line.item.searchQuery} specifications sizes material buying guide`, `${line.item.itemName} types sizes standard India HSN code`];
    const results = dedupeResults((await Promise.all(queries.map((q) => this.x.search.search(q, RESEARCH_RESULTS_PER_QUERY)))).flat());
    if (!results.length) throw new AppError('EXTERNAL_API', 'Web search returned no results', 'Answer the specification questions yourself or try again');
    const r = await extractResearch(this.x.llm, line.item.itemName, line.item.usage?.text ?? null, results);
    const { research, dropped } = groundResearch(r.value, results);

    const usedUrls = [...new Set([...research.specs.map((s) => s.sourceUrl), ...(research.hsn ? [research.hsn.sourceUrl] : [])])];
    const evidenceByUrl = new Map<string, string>();
    const evEvents: Ev[] = [];
    for (const url of usedUrls) {
      const src = results.find((x) => x.url === url)!;
      const ev = await this.cases.storeTextEvidence(caseId, 'webSource', src.title.slice(0, 200) || url, `${src.title}\n${url}\n\n${src.content}`, { url });
      evidenceByUrl.set(url, ev.evidence.evidenceId);
      evEvents.push(ev);
    }
    const next = await this.cases.dispatch(caseId, actor, [
      ...evEvents,
      {
        type: 'checklist.researched',
        lineId,
        specs: research.specs.map((s) => ({ key: s.key, label: s.label, whyItMatters: s.whyItMatters, options: s.options, sourceIds: [evidenceByUrl.get(s.sourceUrl)!] })),
        hsn: research.hsn ? { code: research.hsn.code, sourceIds: [evidenceByUrl.get(research.hsn.sourceUrl)!] } : null,
      },
      this.usage('spec research', r),
    ]);
    return { state: next, dropped };
  }

  /** Bill or photo: values found become "needs confirmation" observations, never confirmed specs. */
  async addUpload(caseId: string, actor: Actor, body: Uint8Array, mimeType: string, kind: 'bill' | 'photo', filename: string): Promise<CaseState> {
    if (actor.kind !== 'buyer') throw new AppError('FORBIDDEN', 'Only the buyer can upload', 'Sign in');
    if (!body.byteLength || body.byteLength > MAX_UPLOAD_BYTES) throw new AppError('VALIDATION', 'File must be under 4 MB', 'Use a smaller photo or a single-page PDF');
    const part = toContentPart(body, mimeType, filename);
    const state = await this.cases.get(caseId, actor);
    this.checkBudget(state);
    const checklists: ChecklistForExtraction[] = state.lineOrder.map((id) => ({
      lineId: id,
      itemName: state.lines[id].item.itemName,
      specs: specAttributes(state.lines[id]).map((a) => ({ key: a.key, label: a.label, options: state.lines[id].checklist.find((c) => c.key === a.key)?.options ?? [] })),
    })).filter((c) => c.specs.length);
    if (!checklists.length) throw new AppError('INVALID_TRANSITION', 'Research the item specifications before uploading', 'Run research first');
    const ev = await this.cases.storeEvidence(caseId, 'upload', `${kind === 'bill' ? 'Old bill' : 'Photo'}: ${filename}`.slice(0, 200), body, mimeType);
    const r = await extractDocument(this.x.llm, part, kind, checklists);
    const obs: Ev[] = r.value.lines.flatMap((l) => l.values.map((v): Ev => ({ type: 'observation.added', lineId: l.lineId, key: v.key, value: v.value, sourceId: ev.evidence.evidenceId })));
    return this.cases.dispatch(caseId, actor, [ev, ...obs, this.usage(`${kind} extraction`, r)]);
  }

  /** Buyer's own answer confirms a spec; the answer text itself is the evidence. */
  async answerSpec(caseId: string, actor: Actor, lineId: string, key: string, value: string, label?: string): Promise<CaseState> {
    const v = value.trim();
    if (!v) throw new AppError('VALIDATION', 'Answer is empty', 'Type or choose a value');
    const ev = await this.cases.storeTextEvidence(caseId, 'buyerAnswer', `Buyer answer: ${label ?? key}`.slice(0, 200), `${lineId}.${key} = ${v}`);
    return this.cases.dispatch(caseId, actor, [ev, { type: 'spec.confirmed', lineId, key, value: v, sourceId: ev.evidence.evidenceId, ...(label ? { label } : {}) }]);
  }

  /** Buyer accepts a value observed in a source (bill, photo) as is. */
  confirmObserved(caseId: string, actor: Actor, lineId: string, key: string, value: string, sourceId: string): Promise<CaseState> {
    return this.cases.dispatch(caseId, actor, [{ type: 'spec.confirmed', lineId, key, value, sourceId }]);
  }

  async setQuantity(caseId: string, actor: Actor, lineId: string, answer: { total?: number; perUsageUnit?: number }, unit: 'pcs' | 'set' | 'kg' | 'm' | 'box'): Promise<CaseState> {
    const state = await this.cases.get(caseId, actor);
    const line = state.lines[lineId];
    if (!line) throw new AppError('NOT_FOUND', `Unknown item ${lineId}`, 'Refresh the case');
    let quantity: number;
    try { quantity = quantityFromAnswer(answer, line.item.usage?.unitsCount ?? null); } catch (e) { throw new AppError('VALIDATION', (e as Error).message, 'Enter the total quantity'); }
    const detail = answer.perUsageUnit !== undefined ? `${answer.perUsageUnit} per unit x ${line.item.usage?.unitsCount} = ${quantity}` : `${quantity}`;
    const ev = await this.cases.storeTextEvidence(caseId, 'buyerAnswer', `Buyer answer: quantity of ${line.item.itemName}`, `${lineId}.quantity = ${detail} ${unit}`);
    return this.cases.dispatch(caseId, actor, [ev, { type: 'item.updated', lineId, quantity, unit, sourceId: ev.evidence.evidenceId }]);
  }

  /** HSN typed by the buyer (from an old bill), with the GST rate if they know it. */
  async setHsn(caseId: string, actor: Actor, lineId: string, hsnCode: string, gstRatePercent?: number): Promise<CaseState> {
    const gstRateBp = gstRatePercent === undefined ? undefined : percentToBp(gstRatePercent);
    const ev = await this.cases.storeTextEvidence(caseId, 'buyerAnswer', 'Buyer answer: HSN code', `${lineId}.hsnCode = ${hsnCode}${gstRatePercent === undefined ? '' : `; GST ${gstRatePercent}%`}`);
    return this.cases.dispatch(caseId, actor, [ev, { type: 'item.updated', lineId, hsnCode, ...(gstRateBp === undefined ? {} : { gstRateBp }), sourceId: ev.evidence.evidenceId }]);
  }

  /** Buyer does not have the HSN; dealers will be asked for HSN and GST rate. */
  skipHsn(caseId: string, actor: Actor, lineId: string): Promise<CaseState> {
    return this.cases.dispatch(caseId, actor, [{ type: 'hsn.skipped', lineId }]);
  }

  /** Looks up HSN and GST rate on the web; result is a suggestion the buyer must accept. */
  async findHsn(caseId: string, actor: Actor, lineId: string): Promise<CaseState> {
    const state = await this.cases.get(caseId, actor);
    this.checkBudget(state);
    const line = state.lines[lineId];
    if (!line) throw new AppError('NOT_FOUND', `Unknown item ${lineId}`, 'Refresh the case');
    const specs = specAttributes(line).filter((a) => a.value).map((a) => `${a.label} ${a.value}`).join(', ');
    const queries = [`${line.item.itemName} HSN code GST rate India`, `${line.item.searchQuery} HSN code`];
    const results = dedupeResults((await Promise.all(queries.map((q) => this.x.search.search(q, RESEARCH_RESULTS_PER_QUERY)))).flat());
    if (!results.length) throw new AppError('EXTERNAL_API', 'Web search returned no results', 'Skip the HSN; dealers will be asked for it');
    const r = await extractHsn(this.x.llm, line.item.itemName, specs, results);
    const g = groundHsn(r.value, results);
    const urls = g ? [g.sourceUrl] : [];
    const evEvents: Ev[] = [];
    for (const url of urls) {
      const src = results.find((x) => x.url === url)!;
      evEvents.push(await this.cases.storeTextEvidence(caseId, 'webSource', src.title.slice(0, 200) || url, `${src.title}\n${url}\n\n${src.content}`, { url }));
    }
    return this.cases.dispatch(caseId, actor, [
      ...evEvents,
      { type: 'hsn.suggested', lineId, code: g?.code ?? null, gstRateBp: g?.gstRatePercent != null ? percentToBp(g.gstRatePercent) : null, sourceIds: evEvents.map((e) => (e as Extract<Ev, { type: 'evidence.added' }>).evidence.evidenceId) },
      this.usage('hsn lookup', r),
    ]);
  }

  /** Buyer accepts the web suggestion; the cited page is the evidence. */
  async acceptHsnSuggestion(caseId: string, actor: Actor, lineId: string): Promise<CaseState> {
    const state = await this.cases.get(caseId, actor);
    const sug = state.lines[lineId]?.hsnSuggestion;
    if (!sug?.code || !sug.sourceIds.length) throw new AppError('INVALID_TRANSITION', 'No HSN suggestion to accept', 'Find it online first, enter it, or skip');
    return this.cases.dispatch(caseId, actor, [{ type: 'item.updated', lineId, hsnCode: sug.code, ...(sug.gstRateBp === null ? {} : { gstRateBp: sug.gstRateBp }), sourceId: sug.sourceIds[0] }]);
  }

  confirmRequirement(caseId: string, actor: Actor, requiredWithinDays: number | null): Promise<CaseState> {
    return this.cases.dispatch(caseId, actor, [{ type: 'requirement.confirmed', requiredWithinDays }]);
  }

  // ---------- Phase 2: dealer discovery ----------

  /**
   * Shops near the buyer from OpenStreetMap (free, no key), plus the merchant directory. Uses the shared
   * shop location, or the buyer's city when no location was shared. Map data has few phone numbers.
   */
  async searchDealers(caseId: string, actor: Actor, radiusKm: number): Promise<{ center: { lat: number; lng: number; label: string }; places: PlaceCandidate[]; directoryConfigured: boolean }> {
    const state = await this.cases.get(caseId, actor);
    this.requireRequirement(state);
    const center = state.buyer.location
      ? { ...state.buyer.location, label: state.buyer.locationLabel ?? `Your shop location (${state.buyer.city})` }
      : await this.x.maps.geocode(`${state.buyer.city}, India`);
    if (!center) throw new AppError('VALIDATION', `Could not find "${state.buyer.city}" on the map`, 'Share your shop location, or add dealers you know yourself');
    const [found, directory] = await Promise.all([this.x.maps.searchDealers(center, radiusKm * 1000), this.x.directory ? this.x.directory() : Promise.resolve(null)]);
    const known = new Set(Object.values(state.dealers).flatMap((d) => [d.phoneE164, d.sourceRef]).filter(Boolean));
    const fromDirectory = (directory ?? []).map((m, i): PlaceCandidate => ({
      placeId: `directory/${i + 1}`, name: m.name, address: m.area ?? '', phoneE164: m.phoneE164, city: state.buyer.city, stateName: null,
      location: null, mapsUri: null, kind: 'merchant directory', distanceKm: null, source: 'directory', channel: m.channel,
    }));
    const fresh = (p: PlaceCandidate): boolean => !known.has(p.placeId) && (!p.phoneE164 || !known.has(p.phoneE164));
    return { center, places: [...fromDirectory, ...found.map((p) => ({ ...p, source: 'openStreetMap' as const }))].filter(fresh), directoryConfigured: directory !== null };
  }

  /**
   * Businesses with a printed phone number, from web search results (Tavily), for the requirement's
   * items in the buyer's city. Each number appears verbatim on the cited page; the page is the source.
   * Nobody is contacted until the buyer chooses to.
   */
  async searchDealersWeb(caseId: string, actor: Actor): Promise<{ places: PlaceCandidate[]; sources: number }> {
    const state = await this.cases.get(caseId, actor);
    const req = this.requireRequirement(state);
    this.checkBudget(state);
    const area = state.buyer.address ? `${state.buyer.address} ${state.buyer.city}` : state.buyer.city;
    const queries = req.lines.slice(0, MAX_WEB_DEALER_QUERIES).map((l) => `${l.itemName} dealers in ${area} contact number`);
    const results = dedupeResults((await Promise.all(queries.map((q) => this.x.search.search(q, WEB_DEALER_RESULTS_PER_QUERY)))).flat());
    if (!results.length) return { places: [], sources: 0 };
    const r = await extractMerchants(this.x.llm, req.lines.map((l) => l.itemName).join(', '), state.buyer.city, results);
    await this.cases.dispatch(caseId, actor, [this.usage('merchant search', r)]);
    const known = new Set(Object.values(state.dealers).map((d) => d.phoneE164).filter(Boolean));
    const places = groundMerchants(r.value, results).filter((m) => !known.has(m.phoneE164)).map((m): PlaceCandidate => ({
      placeId: `web/${m.phoneE164}`, name: m.name, address: m.address ?? '', phoneE164: m.phoneE164, city: state.buyer.city, stateName: null,
      location: null, mapsUri: m.sourceUrl, kind: new URL(m.sourceUrl).hostname.replace(/^www\./, ''), distanceKm: null, source: 'webSearch', channel: null,
    }));
    return { places, sources: results.length };
  }

  async addDealer(caseId: string, actor: Actor, input: {
    name: string;
    city: string;
    stateCode: string | null;
    stateName?: string | null;
    phoneE164: string | null;
    address: string | null;
    source: 'openStreetMap' | 'googlePlaces' | 'buyer' | 'directory' | 'webSearch';
    sourceRef: string | null;
    location: { lat: number; lng: number } | null;
    preferredChannel?: 'whatsapp' | 'call' | null;
  }): Promise<CaseState> {
    const placed = input.location ? { location: input.location, locationLabel: 'shop position on OpenStreetMap' } : await this.approximateDealerLocation(input.address, input.city);
    let stateCode = input.stateCode ?? stateCodeFor(input.stateName ?? null);
    // Map and web entries rarely carry the state: read it from the map at the dealer's position.
    if (!stateCode && placed.location) stateCode = stateCodeFor(await this.x.maps.stateAt(placed.location).catch(() => null));
    if (!stateCode) throw new AppError('VALIDATION', `State of ${input.name} is unknown`, 'Choose the dealer\'s state; GST depends on it');
    const dealer: CaseDealer = {
      dealerId: this.cases.newId('dlr'), name: input.name, city: input.city, stateCode, phoneE164: input.phoneE164, address: input.address,
      source: input.source, sourceRef: input.sourceRef, ...placed, onWhatsApp: null, preferredChannel: input.preferredChannel ?? null,
    };
    let next = await this.cases.dispatch(caseId, actor, [{ type: 'dealer.added', dealer }]);
    if (dealer.phoneE164) {
      await this.repo.putIndex('dealerPhone', dealer.phoneE164, caseId, dealer.dealerId);
      // Best effort: without a linked WhatsApp the dealer shows "not checked" and the buyer can check later.
      try {
        const r = await this.x.messenger.checkNumbers(next.ownerId, [dealer.phoneE164]);
        if (r[dealer.phoneE164] !== undefined) next = await this.cases.dispatch(caseId, actor, [{ type: 'whatsapp.checked', dealerId: dealer.dealerId, onWhatsApp: r[dealer.phoneE164] }]);
      } catch (e) {
        console.info(JSON.stringify({ level: 'info', msg: 'whatsapp check skipped', caseId, dealerId: dealer.dealerId, reason: (e as Error).message }));
      }
    }
    return next;
  }

  /** Buyer-initiated: looks up every dealer number on WhatsApp through the buyer's linked number. */
  async checkWhatsApp(caseId: string, actor: Actor): Promise<CaseState> {
    const state = await this.cases.get(caseId, actor);
    const dealers = Object.values(state.dealers).filter((d) => d.phoneE164);
    if (!dealers.length) return state;
    const r = await this.x.messenger.checkNumbers(state.ownerId, dealers.map((d) => d.phoneE164!));
    const events: Ev[] = dealers.filter((d) => r[d.phoneE164!] !== undefined).map((d) => ({ type: 'whatsapp.checked', dealerId: d.dealerId, onWhatsApp: r[d.phoneE164!] }));
    return events.length ? this.cases.dispatch(caseId, actor, events) : state;
  }

  // ---------- AI chat on WhatsApp ----------

  /**
   * Buyer approval for the AI to carry the WhatsApp conversation with one dealer. Sends the quote
   * request if it was not sent yet; otherwise answers the dealer's last message. The AI never accepts
   * a deal: it gathers terms, asks for the best price once and sends counter-offers within the mandate.
   */
  async startChat(caseId: string, actor: Actor, dealerId: string): Promise<CaseState> {
    let s = await this.cases.dispatch(caseId, actor, [{ type: 'chat.started', dealerId }]);
    if (s.outreach[dealerId]?.status !== 'sent') {
      s = await this.approveOutreach(caseId, actor, [dealerId]);
      if (s.outreach[dealerId]?.status === 'failed') {
        return this.cases.dispatch(caseId, actor, [{ type: 'chat.ended', dealerId, reason: 'failed', detail: (s.outreach[dealerId].lastError ?? 'Quote request could not be sent').slice(0, 300) }]);
      }
      return s;
    }
    return this.chatTurnSafely(caseId, dealerId);
  }

  stopChat(caseId: string, actor: Actor, dealerId: string): Promise<CaseState> {
    return this.cases.dispatch(caseId, actor, [{ type: 'chat.ended', dealerId, reason: 'buyerStopped', detail: null }]);
  }

  /** One AI turn; a failure ends the chat with the reason shown to the buyer instead of failing the inbound message. */
  private async chatTurnSafely(caseId: string, dealerId: string): Promise<CaseState> {
    try {
      return await this.chatTurn(caseId, dealerId);
    } catch (e) {
      const detail = (e instanceof AppError ? `${e.message}. ${e.action}` : (e as Error).message).slice(0, 300);
      console.error(JSON.stringify({ level: 'error', msg: 'ai chat turn failed', caseId, dealerId, detail }));
      const s = await this.loadForActor(caseId, AI_CHAT_ACTOR);
      if (s.chats[dealerId]?.status !== 'active') return s;
      return this.cases.dispatch(caseId, AI_CHAT_ACTOR, [{ type: 'chat.ended', dealerId, reason: 'failed', detail }]);
    }
  }

  /** Answers the dealer's latest message: next step by code (planning/chat.ts), wording by the model within FindMyDeal's facts. */
  private async chatTurn(caseId: string, dealerId: string): Promise<CaseState> {
    const state = await this.loadForActor(caseId, AI_CHAT_ACTOR);
    if (state.chats[dealerId]?.status !== 'active') return state;
    // Reply only when the dealer spoke last, so a retry or a second trigger never double-messages.
    const mine = Object.values(state.evidence).filter((e) => e.dealerId === dealerId);
    const lastIn = mine.filter((e) => e.kind === 'dealerMessage').map((e) => e.at).sort().pop();
    const lastOut = mine.filter((e) => e.kind === 'outboundMessage').map((e) => e.at).sort().pop();
    if (!lastIn || (lastOut && lastOut > lastIn)) return state;
    const dealer = state.dealers[dealerId];
    const req = this.requireRequirement(state);
    const step = nextChatStep(state, dealerId);
    const say = step.kind === 'end' ? { kind: 'thanks' as const } : step;
    const words = await this.chatWording(state, req, dealer, say, await this.dealerWrittenText(state, dealerId));
    const messageId = await this.x.messenger.sendText(state.ownerId, dealer.phoneE164!, words.text);
    const ev = await this.cases.storeTextEvidence(caseId, 'outboundMessage', `AI chat to ${dealer.name} (${messageId})`, words.text, { dealerId });
    const evidenceId = ev.evidence.evidenceId;
    const events: Ev[] = [ev, ...(words.usage ? [words.usage] : [])];
    if (step.kind === 'counter') events.push({ type: 'counter.sent', dealerId, round: step.round, prices: { ...step.prices }, evidenceId });
    events.push({ type: 'chat.replied', dealerId, action: chatActionOf(say), wording: words.wording, evidenceId });
    if (step.kind === 'end') events.push({ type: 'chat.ended', dealerId, reason: step.reason, detail: null });
    return this.cases.dispatch(caseId, AI_CHAT_ACTOR, events);
  }

  /**
   * The model words the message from FindMyDeal's facts only (draftMessage rejects any number not in the
   * facts). If the draft fails its checks or the budget is spent, the fixed template is sent instead and
   * the ledger records "template".
   */
  private async chatWording(state: CaseState, req: Requirement, dealer: CaseDealer, step: Parameters<typeof chatFacts>[3], dealerText: string): Promise<{ text: string; wording: 'ai' | 'template'; usage: Ev | null }> {
    const language = /[\u0900-\u097F]/.test(dealerText.slice(-500)) ? 'Hindi in Devanagari script' : 'Hinglish (Hindi written in English letters), short and polite like a WhatsApp message';
    if (state.llmTokensUsed < this.limits.llmTokenBudgetPerCase) {
      try {
        const r = await draftMessage(this.x.llm, 'chat reply', language, chatFacts(state, req, dealer.name, step));
        return { text: r.value.text, wording: 'ai', usage: this.usage('chat reply', r) };
      } catch (e) {
        if (!(e instanceof AppError) || e.code !== 'LLM_INVALID_OUTPUT') throw e;
      }
    }
    return { text: chatTemplate(state, req, dealer.name, step), wording: 'template', usage: null };
  }

  /**
   * Approximate position for a dealer the buyer typed in, from the address or city, so freight can be
   * estimated. The label says it is approximate and is shown with every distance. A map lookup failure
   * leaves the location unknown, which the comparison shows as "Dealer location unknown".
   */
  private async approximateDealerLocation(address: string | null, city: string): Promise<{ location: { lat: number; lng: number } | null; locationLabel: string | null }> {
    const query = `${address ? `${address}, ` : ''}${city}, India`;
    const hit = await this.x.maps.geocode(query).catch(() => null);
    return hit
      ? { location: { lat: hit.lat, lng: hit.lng }, locationLabel: `${hit.label} (approximate, from the ${address ? 'address' : 'city name'})` }
      : { location: null, locationLabel: null };
  }

  /** Dispatch place the dealer named in a call or message, placed on the map; evidence is the dealer's words. */
  private async dispatchLocationEvents(dealer: CaseDealer, x: QuoteExtraction, evidenceId: string): Promise<Ev[]> {
    if (!x.dispatchFrom) return [];
    const hit = await this.x.maps.geocode(`${x.dispatchFrom.place}, India`).catch(() => null);
    if (!hit) return [];
    return [{ type: 'dealer.located', dealerId: dealer.dealerId, location: { lat: hit.lat, lng: hit.lng }, label: `${hit.label} (approximate; ${dealer.name} said: "${x.dispatchFrom.quote}")`.slice(0, 300), evidenceId }];
  }

  removeDealer(caseId: string, actor: Actor, dealerId: string): Promise<CaseState> {
    return this.cases.dispatch(caseId, actor, [{ type: 'dealer.removed', dealerId }]);
  }

  setMandate(caseId: string, actor: Actor, mandate: Mandate): Promise<CaseState> {
    return this.cases.dispatch(caseId, actor, [{ type: 'mandate.set', mandate }]);
  }

  // ---------- Phase 3: written outreach ----------

  /** The quote request each dealer would receive from the buyer's linked WhatsApp. */
  async previewOutreach(caseId: string, actor: Actor): Promise<{ dealerId: string; params: string[]; text: string }[]> {
    const state = await this.cases.get(caseId, actor);
    const req = this.requireRequirement(state);
    return Object.values(state.dealers).map((d) => {
      const params = rfqParams(state, req);
      return { dealerId: d.dealerId, params, text: renderRfq(params) };
    });
  }

  async approveOutreach(caseId: string, actor: Actor, dealerIds: string[]): Promise<CaseState> {
    if (dealerIds.length > MAX_DEALERS_PER_SEND) {
      throw new AppError('VALIDATION', `Send to at most ${MAX_DEALERS_PER_SEND} dealers at a time`, 'Select fewer dealers and send the rest in a second batch');
    }
    let state = await this.cases.dispatch(caseId, actor, [{ type: 'outreach.approved', dealerIds, channel: 'whatsapp' }]);
    const req = this.requireRequirement(state);
    for (const dealerId of dealerIds) {
      const d = state.dealers[dealerId];
      const params = rfqParams(state, req);
      try {
        const messageId = await this.x.messenger.sendText(state.ownerId, d.phoneE164!, renderRfq(params));
        const ev = await this.cases.storeTextEvidence(caseId, 'outboundMessage', `RFQ to ${d.name}`, renderRfq(params), { dealerId });
        state = await this.cases.dispatch(caseId, actor, [ev, { type: 'outreach.sent', dealerId, channel: 'whatsapp', messageId, evidenceId: ev.evidence.evidenceId }]);
      } catch (e) {
        const reason = e instanceof AppError ? `${e.message}. ${e.action}` : (e as Error).message;
        state = await this.cases.dispatch(caseId, actor, [{ type: 'outreach.failed', dealerId, reason }]);
      }
    }
    return state;
  }

  /**
   * A dealer's written reply (WhatsApp webhook, or pasted/forwarded by the buyer).
   * All written messages from this dealer are re-read together so terms given across several
   * messages combine into one quote. "CONFIRM <code>" confirms a pending verbal quote.
   */
  async ingestDealerMessage(
    caseId: string, actor: Actor, dealerId: string, text: string | null, attachment?: { body: Uint8Array; mimeType: string; filename: string },
  ): Promise<CaseState> {
    let state = await this.loadForActor(caseId, actor);
    const dealer = state.dealers[dealerId];
    if (!dealer) throw new AppError('NOT_FOUND', 'Unknown dealer', 'Add the dealer first');
    this.requireRequirement(state);
    const events: Ev[] = [];
    let attachmentPart: ContentPart | undefined;
    if (attachment) {
      attachmentPart = toContentPart(attachment.body, attachment.mimeType, attachment.filename);
      events.push(await this.cases.storeEvidence(caseId, 'dealerMessage', `Attachment from ${dealer.name}: ${attachment.filename}`.slice(0, 200), attachment.body, attachment.mimeType, { dealerId }));
    }
    if (text?.trim()) events.push(await this.cases.storeTextEvidence(caseId, 'dealerMessage', `Message from ${dealer.name}`, text.trim(), { dealerId }));
    if (!events.length) throw new AppError('VALIDATION', 'Empty message', 'Paste the dealer\'s message text');
    const replyEvidenceId = (events[events.length - 1] as Extract<Ev, { type: 'evidence.added' }>).evidence.evidenceId;
    events.push({ type: 'dealer.replied', dealerId, evidenceId: replyEvidenceId });
    state = await this.cases.dispatch(caseId, actor, events);

    const pending = state.confirmations[dealerId];
    if (pending && text && new RegExp(`\\bconfirm\\s*${pending.code}\\b`, 'i').test(text)) {
      const verbal = state.quotes.find((q) => q.quoteId === pending.quoteId)!;
      const written: Quote = { ...verbal, quoteId: this.cases.newId('q'), confirmation: 'dealerConfirmedInWriting', evidenceIds: [...verbal.evidenceIds, pending.evidenceId, replyEvidenceId] };
      return this.cases.dispatch(caseId, actor, [{ type: 'quote.recorded', quote: written }]);
    }

    const conversation = await this.dealerWrittenText(state, dealerId);
    return this.extractAndRecord(caseId, actor, state, dealer, conversation, attachmentPart, attachment ? 'writtenDocument' : 'whatsappText', dealerEvidenceIds(state, dealerId));
  }

  /** Transcript of a call with a dealer (from the calling agent, or a call the buyer made). */
  async ingestCallTranscript(caseId: string, actor: Actor, dealerId: string, transcript: string): Promise<CaseState> {
    const state = await this.loadForActor(caseId, actor);
    const dealer = state.dealers[dealerId];
    if (!dealer) throw new AppError('NOT_FOUND', 'Unknown dealer', 'Add the dealer first');
    const req = this.requireRequirement(state);
    this.checkBudget(state);
    const ev = await this.cases.storeTextEvidence(caseId, 'callTranscript', `Call with ${dealer.name}`, transcript, { dealerId });
    const r = await extractQuote(this.x.llm, transcript, linesForQuote(req), 'callTranscript');
    logDropped(caseId, dealerId, 'call', r.dropped);
    const claims = claimsFromCall(r.value, req, dealerId, ev.evidence.evidenceId, this.cases.now(), () => this.cases.newId('clm'));
    const a = assembleQuote(r.value, { requirement: req, dealer, quoteId: this.cases.newId('q'), source: 'callTranscript', evidenceIds: [ev.evidence.evidenceId] });
    const events: Ev[] = [ev, { type: 'dealer.replied', dealerId, evidenceId: ev.evidence.evidenceId }, this.usage('call extraction', r)];
    if (claims.length) events.push({ type: 'claims.recorded', claims });
    if (a.quote) events.push({ type: 'quote.recorded', quote: a.quote });
    if (a.missing.length) events.push({ type: 'quote.followup', dealerId, missing: [...a.missing], evidenceId: ev.evidence.evidenceId });
    events.push(...await this.dispatchLocationEvents(dealer, r.value, ev.evidence.evidenceId));
    return this.cases.dispatch(caseId, actor, events);
  }

  /** Buyer-initiated: reads a finished call's saved transcript again (e.g. after the reader improved). */
  async rereadCall(caseId: string, actor: Actor, quoteCallId: string): Promise<CaseState> {
    if (actor.kind !== 'buyer') throw new AppError('FORBIDDEN', 'Only the buyer can re-read a call', 'Sign in');
    const state = await this.cases.get(caseId, actor);
    const call = state.calls[quoteCallId];
    if (!call) throw new AppError('NOT_FOUND', 'Unknown call', 'Refresh the page');
    if (!call.transcriptEvidenceId) throw new AppError('INVALID_TRANSITION', 'This call has no transcript yet', 'Wait for the call to end');
    const transcript = new TextDecoder().decode(await this.cases.readEvidence(state, call.transcriptEvidenceId));
    return this.ingestCallTranscript(caseId, actor, call.dealerId, transcript);
  }
  /** Sends a verbal quote back to the dealer for written confirmation. Buyer-initiated. */
  async requestConfirmation(caseId: string, actor: Actor, dealerId: string): Promise<CaseState> {
    const state = await this.cases.get(caseId, actor);
    const dealer = state.dealers[dealerId];
    const verbal = [...state.quotes].reverse().find((q) => q.dealer.dealerId === dealerId && q.confirmation === 'unconfirmed');
    if (!dealer || !verbal) throw new AppError('INVALID_TRANSITION', 'No unconfirmed quote for this dealer', 'Record a call first');
    if (!dealer.phoneE164) throw new AppError('VALIDATION', 'Dealer has no phone number', 'Add the dealer\'s WhatsApp number');
    const code = String(1000 + (Number(generateOtp()) % 9000));
    const text = confirmationText(state, this.requireRequirement(state), verbal, code);
    const messageId = await this.x.messenger.sendText(state.ownerId, dealer.phoneE164, text);
    const ev = await this.cases.storeTextEvidence(caseId, 'outboundMessage', `Confirmation request to ${dealer.name} (${messageId})`, text, { dealerId });
    return this.cases.dispatch(caseId, actor, [ev, { type: 'confirmation.requested', dealerId, quoteId: verbal.quoteId, code, evidenceId: ev.evidence.evidenceId }]);
  }

  /** Asks the dealer for the terms still missing from their quote. Buyer-initiated. */
  async sendFollowup(caseId: string, actor: Actor, dealerId: string): Promise<CaseState> {
    const state = await this.cases.get(caseId, actor);
    const dealer = state.dealers[dealerId];
    const missing = state.followups[dealerId];
    if (!dealer?.phoneE164 || !missing) throw new AppError('INVALID_TRANSITION', 'Nothing to follow up with this dealer', 'Wait for the dealer\'s quote');
    const text = `Namaste ${dealer.name}, thank you for your quote for ${state.buyer.businessName}. Please also tell us: ${missing.join('; ')}.`;
    const messageId = await this.x.messenger.sendText(state.ownerId, dealer.phoneE164, text);
    const ev = await this.cases.storeTextEvidence(caseId, 'outboundMessage', `Follow-up to ${dealer.name} (${messageId})`, text, { dealerId });
    return this.cases.dispatch(caseId, actor, [ev, { type: 'followup.sent', dealerId, evidenceId: ev.evidence.evidenceId }]);
  }

  // ---------- Phase 4: negotiation (shared by chat and the calling agent) ----------

  async negotiationPlan(caseId: string, actor: Actor, dealerId: string): Promise<{ lineId: string; dealerPricePaise: number; action: NegotiationAction }[]> {
    const state = await this.cases.get(caseId, actor);
    if (!state.mandate) throw new AppError('INVALID_TRANSITION', 'No mandate set', 'Set target and walk-away prices');
    const q = currentQuotes(state).find((x) => x.dealer.dealerId === dealerId);
    if (!q) throw new AppError('INVALID_TRANSITION', 'Dealer has not quoted yet', 'Wait for a quote');
    return q.lines.map((l) => ({ lineId: l.lineId, dealerPricePaise: l.unitPricePaise, action: nextNegotiationAction(l.unitPricePaise, state.mandate!.lines[l.lineId], state.counterRounds[dealerId] ?? 0) }));
  }

  async sendCounterOffer(caseId: string, actor: Actor, dealerId: string): Promise<CaseState> {
    const plan = await this.negotiationPlan(caseId, actor, dealerId);
    const counters = plan.filter((p) => p.action.kind === 'counter');
    if (!counters.length) throw new AppError('INVALID_TRANSITION', 'No counter-offer is due under your mandate', 'Accept the quote or walk away');
    const state = await this.cases.get(caseId, actor);
    const dealer = state.dealers[dealerId];
    if (!dealer.phoneE164) throw new AppError('VALIDATION', 'Dealer has no phone number', 'Add the dealer\'s WhatsApp number');
    const req = this.requireRequirement(state);
    const parts = counters.map((c) => {
      const rl = req.lines.find((l) => l.lineId === c.lineId)!;
      return `${rl.quantity} ${rl.itemName} at ${formatInr((c.action as { pricePaise: number }).pricePaise)} per ${rl.unit}`;
    });
    const text = `Namaste ${dealer.name}, for this order from ${state.buyer.businessName} we can confirm today at: ${parts.join('; ')}. Other terms as per your quote. Please reply if this works.`;
    const messageId = await this.x.messenger.sendText(state.ownerId, dealer.phoneE164, text);
    const ev = await this.cases.storeTextEvidence(caseId, 'outboundMessage', `Counter-offer to ${dealer.name} (${messageId})`, text, { dealerId });
    const round = (state.counterRounds[dealerId] ?? 0) + 1;
    const prices = Object.fromEntries(counters.map((c) => [c.lineId, (c.action as { pricePaise: number }).pricePaise]));
    return this.cases.dispatch(caseId, actor, [ev, { type: 'counter.sent', dealerId, round, prices, evidenceId: ev.evidence.evidenceId }]);
  }

  // ---------- Phase 5: decide and close ----------

  resolveClaim(caseId: string, actor: Actor, claimId: string): Promise<CaseState> {
    return this.cases.dispatch(caseId, actor, [{ type: 'claim.resolved', claimId }]);
  }

  selectOffer(caseId: string, actor: Actor, quoteId: string): Promise<CaseState> {
    return this.cases.dispatch(caseId, actor, [{ type: 'offer.selected', quoteId }]);
  }

  /** Buyer's explicit approval. Fails while any blocker remains (unconfirmed, freight unknown, open conflict). */
  async approveDeal(caseId: string, actor: Actor, quoteId: string): Promise<CaseState> {
    const state = await this.cases.get(caseId, actor);
    const quote = currentQuotes(state).find((q) => q.quoteId === quoteId);
    if (!quote) throw new AppError('NOT_FOUND', 'Quote not found', 'Select a current quote');
    const blockers = finalizeBlockers(quote, claimsForCurrentQuote(state, quote), new Set(state.resolvedClaimIds));
    if (blockers.length) throw new AppError('INVALID_TRANSITION', 'This offer cannot be approved yet', 'Resolve the items listed on the commitment check', { blockers });
    const cost = landedCost(this.requireRequirement(state), quote);
    const chain = await this.cases.chain(caseId, actor);
    return this.cases.dispatch(caseId, actor, [{ type: 'deal.approved', quoteId, totalPaise: cost.totalPaise, ledgerHeadHash: chain[chain.length - 1].hash }]);
  }

  /** Creates the agreement and returns the dealer link. Sends it on WhatsApp when configured; otherwise the buyer shares it. */
  async issueAgreement(caseId: string, actor: Actor, send: boolean): Promise<{ state: CaseState; link: string; sent: boolean; sendError: string | null }> {
    const state = await this.cases.get(caseId, actor);
    if (!state.approved) throw new AppError('INVALID_TRANSITION', 'Approve the deal first', 'Approve the selected offer');
    const quote = state.quotes.find((q) => q.quoteId === state.approved!.quoteId)!;
    const req = this.requireRequirement(state);
    const dealer = state.dealers[quote.dealer.dealerId];
    const chain = await this.cases.chain(caseId, actor);
    const agreementId = this.cases.newId('agr');
    const conditions = claimsForCurrentQuote(state, quote).filter((c) => state.resolvedClaimIds.includes(c.claimId)).length
      ? ['Where the supplier said different terms on a call, the written quotation terms above apply (buyer accepted).'] : [];
    const text = renderAgreement({
      agreementId,
      issuedAt: this.cases.now(),
      requirement: req,
      buyer: { businessName: state.buyer.businessName, city: state.buyer.city },
      quote,
      cost: landedCost(req, quote),
      dealerPhone: dealer.phoneE164,
      ledgerHeadHash: chain[chain.length - 1].hash,
      conditions,
    });
    const sha256 = await agreementHash(text);
    const ev = await this.cases.storeTextEvidence(caseId, 'agreement', `Purchase agreement ${agreementId}`, text, { dealerId: dealer.dealerId });
    const token = generateToken();
    const th = await tokenHash(token);
    const next = await this.cases.dispatch(caseId, actor, [ev, { type: 'agreement.issued', agreementId, quoteId: quote.quoteId, sha256, tokenHash: th, evidenceId: ev.evidence.evidenceId }]);
    await this.repo.putIndex('agreementToken', th, caseId, agreementId);
    const link = `${(await this.limits.appBaseUrl()).replace(/\/$/, '')}/agreement/${token}`;
    if (!send || !dealer.phoneE164) return { state: next, link, sent: false, sendError: dealer.phoneE164 ? null : 'Dealer has no phone number' };
    try {
      await this.x.messenger.sendText(state.ownerId, dealer.phoneE164, `Namaste ${dealer.name}, ${state.buyer.businessName} has approved your quotation. Please review and accept the purchase agreement: ${link}`);
      return { state: next, link, sent: true, sendError: null };
    } catch (e) {
      return { state: next, link, sent: false, sendError: e instanceof AppError ? `${e.message}. ${e.action}` : (e as Error).message };
    }
  }

  async publicAgreement(token: string): Promise<{ text: string; sha256: string; status: 'open' | 'accepted'; dealerName: string; buyerName: string }> {
    const { state } = await this.byToken(token);
    const a = state.agreement!;
    const body = await this.cases.readEvidence(state, a.evidenceId);
    const quote = state.quotes.find((q) => q.quoteId === a.quoteId)!;
    return { text: new TextDecoder().decode(body), sha256: a.sha256, status: a.acceptedEvidenceId ? 'accepted' : 'open', dealerName: quote.dealer.name, buyerName: state.buyer.businessName };
  }

  /** Sends the acceptance OTP to the dealer's WhatsApp. There is no other channel: the OTP proves control of that number. */
  async requestAcceptanceOtp(token: string): Promise<{ expiresAt: string }> {
    const { state, caseId } = await this.byToken(token);
    const a = state.agreement!;
    if (a.acceptedEvidenceId) throw new AppError('INVALID_TRANSITION', 'Agreement already accepted', 'Nothing more to do');
    const dealer = state.dealers[state.quotes.find((q) => q.quoteId === a.quoteId)!.dealer.dealerId];
    if (!dealer.phoneE164) throw new AppError('VALIDATION', 'No phone number on record for the supplier', 'Ask the buyer to add your WhatsApp number');
    const otp = generateOtp();
    await this.x.messenger.sendText(state.ownerId, dealer.phoneE164, `Your FindMyDeal OTP to accept agreement ${a.agreementId} is ${otp}. It expires in 10 minutes. Do not share it.`);
    const expiresAt = new Date(Date.parse(this.cases.now()) + OTP_TTL_MS).toISOString();
    await this.cases.dispatch(caseId, { kind: 'system', component: 'agreement-otp' }, [{ type: 'agreement.otpissued', otpHash: await otpHash(otp, a.agreementId), expiresAt }]);
    return { expiresAt };
  }

  async acceptAgreement(token: string, otp: string, meta: { ip: string; userAgent: string }): Promise<{ accepted: true }> {
    const { state, caseId } = await this.byToken(token);
    const a = state.agreement!;
    const dealerId = state.quotes.find((q) => q.quoteId === a.quoteId)!.dealer.dealerId;
    const result = await checkOtp(otp, a.agreementId, a.otp, this.cases.now());
    if (result !== 'ok') {
      if (result === 'mismatch') await this.cases.dispatch(caseId, { kind: 'system', component: 'agreement-otp' }, [{ type: 'agreement.otpfailed' }]);
      const msg = { expired: 'OTP expired', locked: 'Too many wrong attempts', mismatch: 'Wrong OTP', notIssued: 'Request an OTP first' }[result];
      throw new AppError('OTP_INVALID', msg, result === 'mismatch' ? 'Check the OTP and try again' : 'Request a new OTP');
    }
    const ev = await this.cases.storeTextEvidence(caseId, 'acceptance', `Supplier acceptance of ${a.agreementId}`,
      JSON.stringify({ agreementId: a.agreementId, agreementSha256: a.sha256, acceptedAt: this.cases.now(), ip: meta.ip, userAgent: meta.userAgent.slice(0, 300), method: 'whatsapp-otp' }), { dealerId });
    await this.cases.dispatch(caseId, { kind: 'dealer', dealerId }, [ev, { type: 'agreement.accepted', evidenceId: ev.evidence.evidenceId }]);
    return { accepted: true };
  }

  /** UPI link for the advance, straight to the dealer's UPI ID as stated in their own written message. */
  async createAdvancePaymentLink(caseId: string, actor: Actor): Promise<CaseState> {
    const state = await this.cases.get(caseId, actor);
    if (state.status !== 'closed' || !state.approved) throw new AppError('INVALID_TRANSITION', 'Payment link is available after the supplier accepts the agreement', 'Wait for acceptance');
    const quote = state.quotes.find((q) => q.quoteId === state.approved!.quoteId)!;
    const payee = state.payees[quote.dealer.dealerId];
    if (!payee) throw new AppError('VALIDATION', 'The supplier has not shared a UPI ID in writing', 'Ask the supplier to send their UPI ID on WhatsApp, then forward it here');
    const amountPaise = advanceAmount(state.approved.totalPaise, quote.payment.advancePercent);
    if (!amountPaise) throw new AppError('VALIDATION', 'No advance is due under these payment terms', describePayment(quote.payment));
    const upiLink = upiPaymentLink({ payeeUpiId: payee.upiId, payeeName: quote.dealer.name, amountPaise, note: `Advance ${state.agreement?.agreementId ?? ''}`, reference: state.agreement?.agreementId ?? caseId });
    return this.cases.dispatch(caseId, actor, [{ type: 'payment.linkcreated', upiLink, amountPaise, payeeUpiId: payee.upiId }]);
  }

  // ---------- Inbound routing ----------

  /**
   * Routes an inbound WhatsApp message to the buyer's most recent open case that has this dealer.
   * Only cases owned by the WhatsApp account's tenant are considered.
   */
  async routeInbound(fromE164: string, tenantId: string): Promise<{ caseId: string; dealerId: string } | null> {
    const hits = await this.repo.findIndex('dealerPhone', fromE164);
    for (const h of [...hits].reverse()) {
      const chain = await this.repo.loadChain(h.caseId);
      const owner = (chain[0]?.payload as { event?: { ownerId?: string } } | undefined)?.event?.ownerId;
      if (owner !== tenantId) continue;
      if (!chain.some((e) => e.type === 'case.cancelled' || e.type === 'agreement.accepted')) return { caseId: h.caseId, dealerId: h.ref };
    }
    return null;
  }

  /** A dealer message received on the buyer's linked WhatsApp (from the gateway). */
  async ingestWhatsApp(m: GatewayInbound): Promise<{ routed: boolean; caseId?: string; duplicate?: true }> {
    const route = await this.routeInbound(m.fromE164, m.tenantId);
    if (!route) return { routed: false };
    // The gateway retries on timeouts; a message already stored is not stored or answered again.
    const key = `${m.tenantId}:${m.waMessageId}`;
    if ((await this.repo.findIndex('waMessage', key)).length) return { routed: true, caseId: route.caseId, duplicate: true };
    const attachment = m.attachment ? { body: new Uint8Array(Buffer.from(m.attachment.fileBase64, 'base64')), mimeType: m.attachment.mimeType, filename: m.attachment.filename } : undefined;
    const s = await this.ingestDealerMessage(route.caseId, { kind: 'system', component: 'whatsapp-gateway' }, route.dealerId, m.text, attachment);
    await this.repo.putIndex('waMessage', key, route.caseId, route.dealerId);
    if (s.chats[route.dealerId]?.status === 'active') await this.chatTurnSafely(route.caseId, route.dealerId);
    return { routed: true, caseId: route.caseId };
  }

  // ---------- internals ----------

  private async evaluate(state: CaseState): Promise<EvaluationView> {
    const req = state.requirement!;
    const quotes = currentQuotes(state);
    const freightEstimates: EvaluationView['freightEstimates'] = {};
    const freightEstimateErrors: EvaluationView['freightEstimateErrors'] = {};
    const forComparison = await Promise.all(quotes.map(async (q) => {
      if (q.freight.kind !== 'unknown') return q;
      const dealer = state.dealers[q.dealer.dealerId];
      const rate = state.mandate?.freightRatePaisePerKm ?? null;
      if (rate === null) { freightEstimateErrors[q.quoteId] = 'No transporter rate in your mandate; ask the dealer for freight'; return q; }
      if (!dealer.location || !state.buyer.location) { freightEstimateErrors[q.quoteId] = 'Dealer or shop location unknown; ask the dealer for freight'; return q; }
      try {
        const est = estimateFreight(await this.x.maps.roadDistanceMeters(dealer.location, state.buyer.location), rate);
        // Name both ends, so an approximate dealer position (from a city name) is visible next to the number.
        const f = est.kind === 'estimated' ? { ...est, basis: `${est.basis}; from ${dealer.locationLabel ?? 'dealer position'} to ${state.buyer.locationLabel ?? 'your shop location'}`.slice(0, 500) } : est;
        if (f.kind === 'estimated') freightEstimates[q.quoteId] = { amountPaise: f.amountPaise, basis: f.basis };
        return { ...q, freight: f };
      } catch (e) {
        // Shown to the buyer; the quote stays not-comparable until freight is known.
        freightEstimateErrors[q.quoteId] = e instanceof AppError ? `${e.message}. ${e.action}` : (e as Error).message;
        return q;
      }
    }));
    const recommendation = evaluateQuotes(req, forComparison);
    const blockers: EvaluationView['blockers'] = {};
    const claimChecks: EvaluationView['claimChecks'] = {};
    for (const q of quotes) {
      const claims = claimsForCurrentQuote(state, q);
      blockers[q.quoteId] = finalizeBlockers(q, claims, new Set(state.resolvedClaimIds));
      claimChecks[q.quoteId] = checkClaims(q, claims);
    }
    return { recommendation, blockers, claimChecks, freightEstimates, freightEstimateErrors };
  }

  private async extractAndRecord(
    caseId: string, actor: Actor, state: CaseState, dealer: CaseDealer, text: string, attachment: ContentPart | undefined,
    source: 'whatsappText' | 'writtenDocument', evidenceIds: string[],
  ): Promise<CaseState> {
    this.checkBudget(state);
    const req = this.requireRequirement(state);
    const r = await extractQuote(this.x.llm, text, linesForQuote(req), source, attachment);
    logDropped(caseId, dealer.dealerId, source, r.dropped);
    const events: Ev[] = [this.usage('quote extraction', r)];
    if (r.value.isQuote) {
      const a = assembleQuote(r.value, { requirement: req, dealer, quoteId: this.cases.newId('q'), source, evidenceIds });
      if (a.quote) events.push({ type: 'quote.recorded', quote: a.quote });
      if (a.missing.length) events.push({ type: 'quote.followup', dealerId: dealer.dealerId, missing: [...a.missing], evidenceId: evidenceIds[evidenceIds.length - 1] });
      if (a.upiId) events.push({ type: 'payee.recorded', dealerId: dealer.dealerId, upiId: a.upiId, evidenceId: evidenceIds[evidenceIds.length - 1] });
    } else if (r.value.upiId) {
      events.push({ type: 'payee.recorded', dealerId: dealer.dealerId, upiId: r.value.upiId.value, evidenceId: evidenceIds[evidenceIds.length - 1] });
    }
    if (evidenceIds.length) events.push(...await this.dispatchLocationEvents(dealer, r.value, evidenceIds[evidenceIds.length - 1]));
    return this.cases.dispatch(caseId, actor, events);
  }

  private async dealerWrittenText(state: CaseState, dealerId: string): Promise<string> {
    const items = Object.values(state.evidence)
      .filter((e) => e.dealerId === dealerId && e.kind === 'dealerMessage' && e.mimeType?.startsWith('text/'))
      .sort((a, b) => a.at.localeCompare(b.at));
    const texts = await Promise.all(items.map(async (e) => new TextDecoder().decode(await this.cases.readEvidence(state, e.evidenceId))));
    return texts.join('\n---\n');
  }

  private async loadForActor(caseId: string, actor: Actor): Promise<CaseState> {
    if (actor.kind === 'system') {
      const chain = await this.repo.loadChain(caseId);
      if (!chain.length) throw new AppError('NOT_FOUND', 'Case not found', 'Check the case');
      const owner = (chain[0].payload as { event: { ownerId: string } }).event.ownerId;
      return this.cases.get(caseId, { kind: 'buyer', userId: owner });
    }
    return this.cases.get(caseId, actor);
  }

  private async byToken(token: string): Promise<{ state: CaseState; caseId: string }> {
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) throw new AppError('NOT_FOUND', 'Agreement link is invalid', 'Use the link exactly as received');
    const th = await tokenHash(token);
    const hit = (await this.repo.findIndex('agreementToken', th))[0];
    if (!hit) throw new AppError('NOT_FOUND', 'Agreement link is invalid', 'Use the link exactly as received');
    const state = await this.loadForActor(hit.caseId, { kind: 'system', component: 'public-agreement' });
    if (!state.agreement || state.agreement.tokenHash !== th) throw new AppError('NOT_FOUND', 'Agreement link is invalid', 'Use the link exactly as received');
    return { state, caseId: hit.caseId };
  }

  private requireRequirement(state: CaseState): Requirement {
    if (!state.requirement) throw new AppError('INVALID_TRANSITION', 'Confirm the requirement first', 'Finish the specification questions');
    return state.requirement;
  }

  private checkBudget(state: CaseState): void {
    if (state.llmTokensUsed >= this.limits.llmTokenBudgetPerCase) {
      throw new AppError('LIMIT_EXCEEDED', 'AI usage limit for this case reached', 'Continue by answering questions directly, or start a new case');
    }
  }

  private usage(purpose: string, r: ExtractResult<unknown>): Ev {
    return { type: 'llm.used', purpose, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens };
  }
}

// ---------- pure helpers ----------

/** True when the item's GST rate is known without asking the dealer (buyer-confirmed or verified HSN table). */
function gstRateKnown(l: Requirement['lines'][number]): boolean {
  try { lineGstRate(l, { lineId: l.lineId, unitPricePaise: 0, offeredSpecs: {}, statedGstRateBp: null }, ''); return true; } catch { return false; }
}

/** 18 (%) -> 1800 basis points; rejects rates that are not whole basis points. */
function percentToBp(percent: number): number {
  const bp = Math.round(percent * 100);
  if (!(percent >= 0 && percent <= 100) || Math.abs(bp - percent * 100) > 1e-6) throw new AppError('VALIDATION', 'GST rate must be a percentage like 18 or 5', 'Enter the GST percent from the bill');
  return bp;
}

function dedupeResults(results: SearchResult[]): SearchResult[] {
  const seen = new Set<string>();
  return results.filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
}

/** Values removed by groundQuote: they become follow-up questions; logged without dealer text or numbers. */
function logDropped(caseId: string, dealerId: string, source: string, dropped: readonly string[]): void {
  if (dropped.length) console.info(JSON.stringify({ level: 'info', msg: 'unsupported quote values dropped', caseId, dealerId, source, dropped }));
}

function dealerEvidenceIds(state: CaseState, dealerId: string): string[] {
  return Object.values(state.evidence).filter((e) => e.dealerId === dealerId && e.kind === 'dealerMessage').map((e) => e.evidenceId);
}

export function linesForQuote(req: Requirement): LineForQuote[] {
  return req.lines.map((l) => ({ lineId: l.lineId, itemName: l.itemName, quantity: l.quantity, unit: l.unit, specs: l.specs.map((s) => ({ key: s.key, label: s.label, value: s.value! })) }));
}

/** RFQ template parameters: {{1}} buyer, {{2}} items with specs and quantities, {{3}} delivery city. */
export function rfqParams(state: CaseState, req: Requirement): string[] {
  const items = req.lines.map((l) => `${l.quantity} ${l.unit} ${l.itemName} (${l.specs.map((s) => `${s.label}: ${s.value}`).join(', ')})`).join('; ');
  const needsGst = req.lines.some((l) => !gstRateKnown(l));
  return [state.buyer.businessName, items.slice(0, 900), state.buyer.city, needsGst ? 'ask-gst' : ''];
}

export function renderRfq(p: readonly string[]): string {
  return `Namaste, this is FindMyDeal, an AI assistant requesting a quotation on behalf of ${p[0]}. Required: ${p[1]}. Delivery to ${p[2]}. Please reply with price per piece, whether GST is extra${p[3] ? ', the HSN code and GST rate' : ''}, transport charges, delivery days and payment terms.`;
}

export function confirmationText(state: CaseState, req: Requirement, q: Quote, code: string): string {
  const lines = q.lines.map((l) => {
    const rl = req.lines.find((x) => x.lineId === l.lineId)!;
    return `${rl.quantity} ${rl.itemName} at ${formatInr(l.unitPricePaise)} per ${rl.unit}`;
  });
  const freight = q.freight.kind === 'included' ? 'transport included' : q.freight.kind === 'charged' ? `transport ${formatInr(q.freight.amountPaise)}` : 'transport not discussed';
  return [
    `Namaste ${q.dealer.name}, as discussed on the call with FindMyDeal for ${state.buyer.businessName}:`,
    ...lines.map((l) => `- ${l}`),
    `- GST ${q.priceBasis === 'inclusiveOfGst' ? 'included' : 'extra'}, ${freight}`,
    `- Delivery in ${q.deliveryDays} days; payment: ${describePayment(q.payment)}`,
    `If this is correct, reply: CONFIRM ${code}. If anything is different, reply with the correct terms.`,
  ].join('\n');
}

function toContentPart(body: Uint8Array, mimeType: string, filename: string): ContentPart {
  if (mimeType === 'application/pdf') return { document: { format: 'pdf', name: filename.replace(/[^A-Za-z0-9 ()[\]-]/g, ' ').slice(0, 50).trim() || 'document', bytes: body } };
  const format = ({ 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' } as const)[mimeType as 'image/jpeg'];
  if (!format) throw new AppError('VALIDATION', `Unsupported file type ${mimeType}`, 'Upload a JPEG, PNG, WebP image or a PDF');
  return { image: { format, bytes: body } };
}
