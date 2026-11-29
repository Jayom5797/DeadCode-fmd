import { Claim, normalizeSpecValue, Quote, Requirement, SpecAttribute, Unit } from '@findmydeal/core';
import { z } from 'zod';
import { AppError } from '../errors';
import { Actor, BuyerProfile, CallStatus, CaseDealer, CaseEvent, ChatEndReason, ChecklistSpec, Evidence, ExtractedItem, Mandate, ReportedQuote, TERMINAL_CALL_STATUSES } from './events';

export type UnitT = z.infer<typeof Unit>;

export type CaseStatus = 'capturing' | 'clarifying' | 'sourcing' | 'deciding' | 'closing' | 'closed' | 'cancelled';

export interface Observation { readonly key: string; readonly value: string; readonly sourceId: string }

export interface LineState {
  readonly item: ExtractedItem;
  readonly quantity: number | null;
  readonly unit: UnitT | null;
  readonly hsnCode: string | null;
  readonly hsnSourceIds: readonly string[];
  /** GST rate the buyer confirmed for the item, in basis points. */
  readonly gstRateBp: number | null;
  readonly hsnSkipped: boolean;
  /** Latest web lookup; null = not looked up. code null = nothing found. */
  readonly hsnSuggestion: { readonly code: string | null; readonly gstRateBp: number | null; readonly sourceIds: readonly string[] } | null;
  readonly checklist: readonly ChecklistSpec[];
  readonly researched: boolean;
  readonly observations: readonly Observation[];
  readonly confirmed: Readonly<Record<string, { value: string; sourceId: string; label: string }>>;
}

export interface OutreachState {
  readonly status: 'approved' | 'sent' | 'failed' | 'replied';
  readonly channel: 'whatsapp' | 'call';
  readonly messageIds: readonly string[];
  readonly lastError?: string;
}

export interface QuoteCall {
  readonly quoteCallId: string;
  readonly dealerId: string;
  readonly provider: 'omnidimension' | 'twilio';
  readonly language: 'hi' | 'mr' | 'en';
  readonly account: string | null;
  readonly externalCallId: string | null;
  readonly providerCallIds: readonly string[];
  readonly status: CallStatus;
  readonly reported: ReportedQuote | null;
  readonly recordingUrl: string | null;
  readonly transcriptEvidenceId: string | null;
  readonly payloadEvidenceIds: readonly string[];
  readonly reason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
export interface AgreementState {
  readonly agreementId: string;
  readonly quoteId: string;
  readonly sha256: string;
  readonly tokenHash: string;
  readonly evidenceId: string;
  readonly otp: { readonly hash: string; readonly expiresAt: string; readonly failedAttempts: number } | null;
  readonly acceptedEvidenceId: string | null;
}

export interface ChatState {
  readonly status: 'active' | 'ended';
  readonly startedAt: string;
  readonly replies: number;
  readonly bestPriceAsked: boolean;
  readonly endedReason: ChatEndReason | null;
  readonly endedDetail: string | null;
}
export interface CaseState {
  readonly caseId: string;
  readonly ownerId: string;
  readonly buyer: BuyerProfile;
  readonly status: CaseStatus;
  readonly openedAt: string;
  readonly updatedAt: string;
  readonly request: { readonly transcript: string; readonly language: string; readonly evidenceId: string } | null;
  readonly lines: Readonly<Record<string, LineState>>;
  readonly lineOrder: readonly string[];
  readonly requirement: Requirement | null;
  readonly evidence: Readonly<Record<string, Evidence>>;
  readonly dealers: Readonly<Record<string, CaseDealer>>;
  readonly mandate: Mandate | null;
  readonly outreach: Readonly<Record<string, OutreachState>>;
  readonly followups: Readonly<Record<string, readonly string[]>>;
  readonly confirmations: Readonly<Record<string, { readonly quoteId: string; readonly code: string; readonly evidenceId: string }>>;
  readonly counterRounds: Readonly<Record<string, number>>;
  readonly calls: Readonly<Record<string, QuoteCall>>;
  /** AI WhatsApp conversations, by dealer id. */
  readonly chats: Readonly<Record<string, ChatState>>;
  readonly quotes: readonly Quote[];
  readonly claims: readonly Claim[];
  readonly payees: Readonly<Record<string, { upiId: string; evidenceId: string }>>;
  readonly resolvedClaimIds: readonly string[];
  readonly selectedQuoteId: string | null;
  readonly approved: { readonly quoteId: string; readonly totalPaise: number; readonly at: string } | null;
  readonly agreement: AgreementState | null;
  readonly payment: { readonly upiLink: string; readonly amountPaise: number; readonly payeeUpiId: string } | null;
  readonly llmTokensUsed: number;
  readonly cancelReason: string | null;
}

const bad = (message: string, details: Record<string, unknown> = {}): AppError =>
  new AppError('INVALID_TRANSITION', message, 'Refresh the case and follow the next step shown', details);

function requireStatus(s: CaseState, allowed: readonly CaseStatus[], what: string): void {
  if (!allowed.includes(s.status)) throw bad(`Cannot ${what} while the case is ${s.status}`, { status: s.status, allowed });
}

function requireLine(s: CaseState, lineId: string): LineState {
  const l = s.lines[lineId];
  if (!l) throw bad(`Unknown item ${lineId}`, { lineId });
  return l;
}

function requireEvidence(s: CaseState, ...ids: string[]): void {
  for (const id of ids) if (!s.evidence[id]) throw bad(`Unknown evidence ${id}`, { evidenceId: id });
}

/** Component name of the AI WhatsApp chat; it acts only for dealers whose chat the buyer started. */
export const AI_CHAT_COMPONENT = 'ai-chat';
/** The buyer, or the AI chat while the buyer's approved chat with this dealer is active. */
function requireBuyerOrChat(actor: Actor, s: CaseState, dealerId: string, what: string): void {
  if (actor.kind === 'system' && actor.component === AI_CHAT_COMPONENT && s.chats[dealerId]?.status === 'active') return;
  requireBuyer(actor, s, what);
}
function requireBuyer(actor: Actor, s: CaseState, what: string): void {
  if (actor.kind !== 'buyer' || actor.userId !== s.ownerId) throw new AppError('FORBIDDEN', `Only the buyer can ${what}`, 'Sign in as the buyer who owns this case');
}

const withLine = (s: CaseState, lineId: string, patch: Partial<LineState>): CaseState =>
  ({ ...s, lines: { ...s.lines, [lineId]: { ...s.lines[lineId], ...patch } } });

/** Derives the buyer-facing spec attributes for a line: confirmed, needs confirmation, or missing. */
export function specAttributes(line: LineState): SpecAttribute[] {
  const keys = [...line.checklist.map((c) => c.key), ...Object.keys(line.confirmed).filter((k) => !line.checklist.some((c) => c.key === k))];
  return keys.map((key): SpecAttribute => {
    const label = line.checklist.find((c) => c.key === key)?.label ?? line.confirmed[key]?.label ?? key;
    const conf = line.confirmed[key];
    if (conf) return { key, label, value: conf.value, status: 'confirmed', sourceIds: [conf.sourceId] };
    const obs = line.observations.filter((o) => o.key === key);
    if (!obs.length) return { key, label, value: null, status: 'missing', sourceIds: [] };
    return { key, label, value: obs[obs.length - 1].value, status: 'needsConfirmation', sourceIds: obs.map((o) => o.sourceId) };
  });
}

export interface Discrepancy {
  readonly lineId: string;
  readonly key: string;
  readonly candidates: readonly Observation[];
}

/** Unconfirmed specs where sources disagree after mechanical normalisation. */
export function discrepancies(s: CaseState): Discrepancy[] {
  const out: Discrepancy[] = [];
  for (const lineId of s.lineOrder) {
    const line = s.lines[lineId];
    const keys = new Set(line.observations.map((o) => o.key));
    for (const key of keys) {
      if (line.confirmed[key]) continue;
      const obs = line.observations.filter((o) => o.key === key);
      if (new Set(obs.map((o) => normalizeSpecValue(o.value))).size > 1) out.push({ lineId, key, candidates: obs });
    }
  }
  return out;
}

/** Latest quote per dealer, in dealer insertion order. */
export function currentQuotes(s: CaseState): Quote[] {
  const latest = new Map<string, Quote>();
  for (const q of s.quotes) latest.set(q.dealer.dealerId, q);
  return [...latest.values()];
}

/** Claims are what a dealer SAID on a call; they are keyed to the dealer, not to a quote. */
export const DEALER_CLAIM_PREFIX = 'dealer:';

/** All claims a dealer made, re-pointed at that dealer's current quote for the commitment check. */
export function claimsForCurrentQuote(s: CaseState, quote: Quote): Claim[] {
  const key = `${DEALER_CLAIM_PREFIX}${quote.dealer.dealerId}`;
  return s.claims.filter((c) => c.quoteId === key).map((c) => ({ ...c, quoteId: quote.quoteId }));
}

function buildRequirement(s: CaseState, requiredWithinDays: number | null): Requirement {
  const problems: string[] = [];
  const lines = s.lineOrder.map((lineId) => {
    const l = s.lines[lineId];
    const specs = specAttributes(l);
    if (!specs.length) problems.push(`${l.item.itemName}: no specifications`);
    for (const sp of specs) if (sp.status !== 'confirmed') problems.push(`${l.item.itemName}: ${sp.label} is ${sp.status}`);
    if (l.quantity === null) problems.push(`${l.item.itemName}: quantity missing`);
    if (l.unit === null) problems.push(`${l.item.itemName}: unit missing`);
    if (l.hsnCode === null && !l.hsnSkipped) problems.push(`${l.item.itemName}: HSN code missing (enter it, find it online, or skip)`);
    return { lineId, itemName: l.item.itemName, hsnCode: l.hsnCode, gstRateBp: l.gstRateBp, quantity: l.quantity, unit: l.unit, specs };
  });
  if (problems.length) throw bad('Requirement is not complete', { problems });
  return Requirement.parse({ requirementId: `${s.caseId}-req`, buyer: { businessName: s.buyer.businessName, stateCode: s.buyer.stateCode }, lines, requiredWithinDays });
}

export function initialState(caseId: string, at: string, ownerId: string, buyer: BuyerProfile): CaseState {
  return {
    caseId,
    ownerId,
    buyer,
    status: 'capturing',
    openedAt: at,
    updatedAt: at,
    request: null,
    lines: {},
    lineOrder: [],
    requirement: null,
    evidence: {},
    dealers: {},
    mandate: null,
    outreach: {},
    followups: {},
    confirmations: {},
    counterRounds: {},
    calls: {},
    chats: {},
    quotes: [],
    claims: [],
    payees: {},
    resolvedClaimIds: [],
    selectedQuoteId: null,
    approved: null,
    agreement: null,
    payment: null,
    llmTokensUsed: 0,
    cancelReason: null,
  };
}

const PRE_REQUIREMENT: readonly CaseStatus[] = ['capturing', 'clarifying'];
const QUOTING: readonly CaseStatus[] = ['sourcing', 'deciding'];

/**
 * Applies one validated event. Throws INVALID_TRANSITION or FORBIDDEN; never partially applies.
 * The first event of every case must be case.opened.
 */
export function applyEvent(prev: CaseState | null, caseId: string, at: string, actor: Actor, ev: CaseEvent): CaseState {
  if (!prev) {
    if (ev.type !== 'case.opened') throw bad('A case must start with case.opened');
    if (actor.kind !== 'buyer' || actor.userId !== ev.ownerId) throw new AppError('FORBIDDEN', 'Only the buyer can open a case', 'Sign in');
    return initialState(caseId, at, ev.ownerId, ev.buyer);
  }
  if (prev.status === 'cancelled' || prev.status === 'closed') throw bad(`Case is ${prev.status}`);
  const s: CaseState = { ...prev, updatedAt: at };

  switch (ev.type) {
    case 'case.opened':
      throw bad('Case already opened');

    case 'evidence.added':
      if (s.evidence[ev.evidence.evidenceId]) throw bad('Duplicate evidence id', { evidenceId: ev.evidence.evidenceId });
      return { ...s, evidence: { ...s.evidence, [ev.evidence.evidenceId]: ev.evidence } };

    case 'llm.used':
      return { ...s, llmTokensUsed: s.llmTokensUsed + ev.inputTokens + ev.outputTokens };

    case 'request.captured':
      requireBuyer(actor, s, 'state the request');
      requireStatus(s, PRE_REQUIREMENT, 'change the request');
      requireEvidence(s, ev.evidenceId);
      return { ...s, request: { transcript: ev.transcript, language: ev.language, evidenceId: ev.evidenceId }, lines: {}, lineOrder: [], status: 'capturing' };

    case 'items.extracted': {
      requireStatus(s, PRE_REQUIREMENT, 'extract items');
      if (!s.request) throw bad('No request captured yet');
      requireEvidence(s, ...ev.evidenceIds);
      const lines: Record<string, LineState> = {};
      for (const item of ev.items) {
        if (lines[item.lineId]) throw bad('Duplicate line id', { lineId: item.lineId });
        lines[item.lineId] = {
          item,
          quantity: item.quantity?.value ?? null,
          unit: item.quantity?.unit ?? null,
          hsnCode: null,
          hsnSourceIds: [],
          gstRateBp: null,
          hsnSkipped: false,
          hsnSuggestion: null,
          checklist: [],
          researched: false,
          observations: [],
          confirmed: {},
        };
      }
      return { ...s, lines, lineOrder: ev.items.map((i) => i.lineId), status: 'clarifying' };
    }

    case 'checklist.researched': {
      requireStatus(s, ['clarifying'], 'record research');
      requireLine(s, ev.lineId);
      requireEvidence(s, ...ev.specs.flatMap((x) => x.sourceIds), ...(ev.hsn?.sourceIds ?? []));
      const keys = ev.specs.map((x) => x.key);
      if (new Set(keys).size !== keys.length) throw bad('Duplicate spec keys', { keys });
      const line = s.lines[ev.lineId];
      return withLine(s, ev.lineId, {
        checklist: ev.specs,
        researched: true,
        hsnCode: line.hsnCode ?? ev.hsn?.code ?? null,
        hsnSourceIds: line.hsnCode ? line.hsnSourceIds : (ev.hsn?.sourceIds ?? []),
      });
    }

    case 'observation.added': {
      requireStatus(s, ['clarifying'], 'add an observation');
      const line = requireLine(s, ev.lineId);
      requireEvidence(s, ev.sourceId);
      return withLine(s, ev.lineId, { observations: [...line.observations, { key: ev.key, value: ev.value, sourceId: ev.sourceId }] });
    }

    case 'item.updated': {
      requireBuyer(actor, s, 'edit an item');
      requireStatus(s, ['clarifying'], 'edit an item');
      const line = requireLine(s, ev.lineId);
      requireEvidence(s, ev.sourceId);
      return withLine(s, ev.lineId, {
        quantity: ev.quantity ?? line.quantity,
        unit: ev.unit ?? line.unit,
        hsnCode: ev.hsnCode ?? line.hsnCode,
        hsnSourceIds: ev.hsnCode ? [ev.sourceId] : line.hsnSourceIds,
        gstRateBp: ev.gstRateBp ?? line.gstRateBp,
        hsnSkipped: ev.hsnCode ? false : line.hsnSkipped,
      });
    }

    case 'hsn.skipped':
      requireBuyer(actor, s, 'skip the HSN code');
      requireStatus(s, ['clarifying'], 'skip the HSN code');
      requireLine(s, ev.lineId);
      return withLine(s, ev.lineId, { hsnSkipped: true });

    case 'hsn.suggested':
      requireStatus(s, ['clarifying'], 'record an HSN suggestion');
      requireLine(s, ev.lineId);
      requireEvidence(s, ...ev.sourceIds);
      return withLine(s, ev.lineId, { hsnSuggestion: { code: ev.code, gstRateBp: ev.gstRateBp, sourceIds: ev.sourceIds } });
    case 'spec.confirmed': {
      requireBuyer(actor, s, 'confirm a specification');
      requireStatus(s, ['clarifying'], 'confirm a specification');
      const line = requireLine(s, ev.lineId);
      requireEvidence(s, ev.sourceId);
      const known = line.checklist.find((c) => c.key === ev.key);
      const label = known?.label ?? ev.label ?? line.confirmed[ev.key]?.label;
      if (!label) throw bad('A new specification needs a label', { key: ev.key });
      return withLine(s, ev.lineId, { confirmed: { ...line.confirmed, [ev.key]: { value: ev.value, sourceId: ev.sourceId, label } } });
    }

    case 'requirement.confirmed': {
      requireBuyer(actor, s, 'confirm the requirement');
      requireStatus(s, ['clarifying'], 'confirm the requirement');
      const open = discrepancies(s);
      if (open.length) throw bad('Resolve conflicting values first', { discrepancies: open.map((d) => `${d.lineId}.${d.key}`) });
      return { ...s, requirement: buildRequirement(s, ev.requiredWithinDays), status: 'sourcing' };
    }

    case 'dealer.added':
      requireBuyer(actor, s, 'add a dealer');
      requireStatus(s, QUOTING, 'add a dealer');
      if (s.dealers[ev.dealer.dealerId]) throw bad('Dealer already added', { dealerId: ev.dealer.dealerId });
      if (ev.dealer.phoneE164 && Object.values(s.dealers).some((d) => d.phoneE164 === ev.dealer.phoneE164)) {
        throw bad('A dealer with this phone number is already added', { phone: ev.dealer.phoneE164 });
      }
      return { ...s, dealers: { ...s.dealers, [ev.dealer.dealerId]: ev.dealer } };

    case 'dealer.removed': {
      requireBuyer(actor, s, 'remove a dealer');
      requireStatus(s, QUOTING, 'remove a dealer');
      if (!s.dealers[ev.dealerId]) throw bad('Unknown dealer', { dealerId: ev.dealerId });
      if (s.quotes.some((q) => q.dealer.dealerId === ev.dealerId)) throw bad('Dealer already quoted; keep for the record');
      const { [ev.dealerId]: _gone, ...rest } = s.dealers;
      return { ...s, dealers: rest };
    }
    case 'whatsapp.checked': {
      const d = s.dealers[ev.dealerId];
      if (!d) throw bad('Unknown dealer', { dealerId: ev.dealerId });
      return { ...s, dealers: { ...s.dealers, [ev.dealerId]: { ...d, onWhatsApp: ev.onWhatsApp } } };
    }
    case 'chat.started': {
      requireBuyer(actor, s, 'start an AI chat');
      requireStatus(s, QUOTING, 'start an AI chat');
      if (!s.mandate) throw bad('Set target and walk-away prices before the AI chats with dealers');
      const d = s.dealers[ev.dealerId];
      if (!d) throw bad('Unknown dealer', { dealerId: ev.dealerId });
      if (!d.phoneE164) throw bad(` has no phone number`, { dealerId: ev.dealerId });
      if (d.onWhatsApp === false) throw bad(` is not on WhatsApp`, { dealerId: ev.dealerId });
      if (s.chats[ev.dealerId]?.status === 'active') throw bad('The AI is already chatting with this dealer');
      return { ...s, chats: { ...s.chats, [ev.dealerId]: { status: 'active', startedAt: at, replies: 0, bestPriceAsked: false, endedReason: null, endedDetail: null } } };
    }
    case 'chat.replied': {
      requireBuyerOrChat(actor, s, ev.dealerId, 'reply in the AI chat');
      requireEvidence(s, ev.evidenceId);
      const c = s.chats[ev.dealerId];
      if (c?.status !== 'active') throw bad('No active AI chat with this dealer');
      return { ...s, chats: { ...s.chats, [ev.dealerId]: { ...c, replies: c.replies + 1, bestPriceAsked: c.bestPriceAsked || ev.action === 'askBestPrice' } } };
    }
    case 'chat.ended': {
      requireBuyerOrChat(actor, s, ev.dealerId, 'end the AI chat');
      const c = s.chats[ev.dealerId];
      if (c?.status !== 'active') throw bad('No active AI chat with this dealer');
      return { ...s, chats: { ...s.chats, [ev.dealerId]: { ...c, status: 'ended', endedReason: ev.reason, endedDetail: ev.detail } } };
    }
    case 'dealer.located': {
      // Recorded by the system from the dealer's own words (call or message); evidence is linked.
      const d = s.dealers[ev.dealerId];
      if (!d) throw bad('Unknown dealer', { dealerId: ev.dealerId });
      return { ...s, dealers: { ...s.dealers, [ev.dealerId]: { ...d, location: ev.location, locationLabel: ev.label } } };
    }

    case 'mandate.set': {
      requireBuyer(actor, s, 'set the mandate');
      requireStatus(s, QUOTING, 'set the mandate');
      const lineIds = s.requirement!.lines.map((l) => l.lineId);
      const missing = lineIds.filter((id) => !ev.mandate.lines[id]);
      const extra = Object.keys(ev.mandate.lines).filter((id) => !lineIds.includes(id));
      if (missing.length || extra.length) throw bad('Mandate must cover exactly the requirement items', { missing, extra });
      return { ...s, mandate: ev.mandate };
    }

    case 'outreach.approved': {
      requireBuyer(actor, s, 'approve outreach');
      requireStatus(s, QUOTING, 'approve outreach');
      if (!s.mandate) throw bad('Set target and walk-away prices before contacting dealers');
      if (ev.channel === 'call' && !s.mandate.allowCalls) throw bad('Calls are not allowed by the mandate');
      const outreach = { ...s.outreach };
      for (const id of ev.dealerIds) {
        const d = s.dealers[id];
        if (!d) throw bad('Unknown dealer', { dealerId: id });
        if (!d.phoneE164) throw bad(`${d.name} has no phone number`, { dealerId: id });
        outreach[id] = { status: 'approved', channel: ev.channel, messageIds: outreach[id]?.messageIds ?? [] };
      }
      return { ...s, outreach };
    }

    case 'outreach.sent': {
      requireEvidence(s, ev.evidenceId);
      const o = s.outreach[ev.dealerId];
      if (!o) throw bad('Outreach was not approved for this dealer', { dealerId: ev.dealerId });
      return { ...s, outreach: { ...s.outreach, [ev.dealerId]: { ...o, status: 'sent', messageIds: [...o.messageIds, ev.messageId] } } };
    }

    case 'outreach.failed': {
      const o = s.outreach[ev.dealerId];
      if (!o) throw bad('Outreach was not approved for this dealer', { dealerId: ev.dealerId });
      return { ...s, outreach: { ...s.outreach, [ev.dealerId]: { ...o, status: 'failed', lastError: ev.reason } } };
    }

    case 'dealer.replied': {
      requireEvidence(s, ev.evidenceId);
      if (!s.dealers[ev.dealerId]) throw bad('Unknown dealer', { dealerId: ev.dealerId });
      const o = s.outreach[ev.dealerId];
      return o ? { ...s, outreach: { ...s.outreach, [ev.dealerId]: { ...o, status: 'replied' } } } : s;
    }

    case 'quote.recorded': {
      requireStatus(s, QUOTING, 'record a quote');
      const d = s.dealers[ev.quote.dealer.dealerId];
      if (!d) throw bad('Quote from an unknown dealer', { dealerId: ev.quote.dealer.dealerId });
      if (s.quotes.some((q) => q.quoteId === ev.quote.quoteId)) throw bad('Duplicate quote id');
      requireEvidence(s, ...ev.quote.evidenceIds);
      const reqLines = s.requirement!.lines.map((l) => l.lineId).sort();
      const qLines = ev.quote.lines.map((l) => l.lineId).sort();
      if (reqLines.join() !== qLines.join()) throw bad('Quote must price every requirement item', { reqLines, qLines });
      const { [d.dealerId]: _done, ...followups } = s.followups;
      const { [d.dealerId]: _conf, ...otherConfirmations } = s.confirmations;
      const confirmations = ev.quote.confirmation === 'dealerConfirmedInWriting' ? otherConfirmations : s.confirmations;
      return { ...s, quotes: [...s.quotes, ev.quote], followups, confirmations, status: s.status === 'sourcing' ? 'deciding' : s.status };
    }

    case 'quote.followup':
      requireStatus(s, QUOTING, 'record follow-up questions');
      requireEvidence(s, ev.evidenceId);
      return { ...s, followups: { ...s.followups, [ev.dealerId]: ev.missing } };

    case 'claims.recorded':
      requireStatus(s, QUOTING, 'record claims');
      for (const c of ev.claims) {
        const dealerId = c.quoteId.startsWith(DEALER_CLAIM_PREFIX) ? c.quoteId.slice(DEALER_CLAIM_PREFIX.length) : null;
        if (!dealerId || !s.dealers[dealerId]) throw bad('Claim must refer to a known dealer as dealer:<id>', { claimId: c.claimId });
        if (s.claims.some((x) => x.claimId === c.claimId)) throw bad('Duplicate claim id', { claimId: c.claimId });
        requireEvidence(s, c.source.evidenceId);
      }
      return { ...s, claims: [...s.claims, ...ev.claims] };

    case 'confirmation.requested': {
      requireBuyer(actor, s, 'ask a dealer to confirm');
      requireStatus(s, QUOTING, 'ask a dealer to confirm');
      requireEvidence(s, ev.evidenceId);
      const q = s.quotes.find((x) => x.quoteId === ev.quoteId);
      if (!q || q.dealer.dealerId !== ev.dealerId) throw bad('Quote does not belong to this dealer');
      if (q.confirmation === 'dealerConfirmedInWriting') throw bad('Quote is already confirmed in writing');
      return { ...s, confirmations: { ...s.confirmations, [ev.dealerId]: { quoteId: ev.quoteId, code: ev.code, evidenceId: ev.evidenceId } } };
    }

    case 'counter.sent': {
      requireBuyerOrChat(actor, s, ev.dealerId, 'send a counter-offer');
      requireStatus(s, QUOTING, 'send a counter-offer');
      requireEvidence(s, ev.evidenceId);
      if (!s.dealers[ev.dealerId]) throw bad('Unknown dealer', { dealerId: ev.dealerId });
      const done = s.counterRounds[ev.dealerId] ?? 0;
      if (ev.round !== done + 1) throw bad('Counter-offer round out of order', { expected: done + 1, got: ev.round });
      return { ...s, counterRounds: { ...s.counterRounds, [ev.dealerId]: ev.round } };
    }

    case 'followup.sent':
      requireBuyerOrChat(actor, s, ev.dealerId, 'send a follow-up');
      requireEvidence(s, ev.evidenceId);
      if (!s.followups[ev.dealerId]) throw bad('Nothing to follow up with this dealer');
      return s;

    case 'call.queued':
      requireStatus(s, QUOTING, 'place a call');
      if (!s.dealers[ev.dealerId]) throw bad('Unknown dealer', { dealerId: ev.dealerId });
      if (s.calls[ev.quoteCallId]) throw bad('Duplicate call id');
      return {
        ...s,
        calls: {
          ...s.calls,
          [ev.quoteCallId]: {
            quoteCallId: ev.quoteCallId,
            dealerId: ev.dealerId,
            provider: ev.provider,
            language: ev.language,
            account: null,
            externalCallId: null,
            providerCallIds: [],
            status: 'queued',
            reported: null,
            recordingUrl: null,
            transcriptEvidenceId: null,
            payloadEvidenceIds: [],
            reason: null,
            createdAt: at,
            updatedAt: at,
          },
        },
      };

    case 'call.dispatched': {
      const call = s.calls[ev.quoteCallId];
      if (!call) throw bad('Unknown call', { quoteCallId: ev.quoteCallId });
      return { ...s, calls: { ...s.calls, [ev.quoteCallId]: { ...call, externalCallId: ev.externalCallId, account: ev.account, updatedAt: at } } };
    }

    case 'call.updated': {
      const call = s.calls[ev.quoteCallId];
      if (!call) throw bad('Unknown call', { quoteCallId: ev.quoteCallId });
      if (ev.transcriptEvidenceId) requireEvidence(s, ev.transcriptEvidenceId);
      if (ev.payloadEvidenceId) requireEvidence(s, ev.payloadEvidenceId);
      // A late "ringing" after "completed" must not reopen a finished call.
      const status = TERMINAL_CALL_STATUSES.includes(call.status) && !TERMINAL_CALL_STATUSES.includes(ev.status) ? call.status : ev.status;
      return {
        ...s,
        calls: {
          ...s.calls,
          [ev.quoteCallId]: {
            ...call,
            status,
            providerCallIds: ev.providerCallId ? [...new Set([...call.providerCallIds, ev.providerCallId])] : call.providerCallIds,
            reported: ev.reported ?? call.reported,
            recordingUrl: ev.recordingUrl ?? call.recordingUrl,
            transcriptEvidenceId: ev.transcriptEvidenceId ?? call.transcriptEvidenceId,
            payloadEvidenceIds: ev.payloadEvidenceId ? [...call.payloadEvidenceIds, ev.payloadEvidenceId] : call.payloadEvidenceIds,
            reason: ev.reason ?? call.reason,
            updatedAt: at,
          },
        },
      };
    }
    case 'payee.recorded':
      requireEvidence(s, ev.evidenceId);
      if (!s.dealers[ev.dealerId]) throw bad('Unknown dealer', { dealerId: ev.dealerId });
      return { ...s, payees: { ...s.payees, [ev.dealerId]: { upiId: ev.upiId, evidenceId: ev.evidenceId } } };

    case 'claim.resolved':
      requireBuyer(actor, s, 'resolve a conflict');
      requireStatus(s, QUOTING, 'resolve a conflict');
      if (!s.claims.some((c) => c.claimId === ev.claimId)) throw bad('Unknown claim', { claimId: ev.claimId });
      return { ...s, resolvedClaimIds: [...new Set([...s.resolvedClaimIds, ev.claimId])] };

    case 'offer.selected':
      requireBuyer(actor, s, 'select an offer');
      requireStatus(s, ['deciding'], 'select an offer');
      if (!currentQuotes(s).some((q) => q.quoteId === ev.quoteId)) throw bad('Only a dealer\'s latest quote can be selected', { quoteId: ev.quoteId });
      return { ...s, selectedQuoteId: ev.quoteId };

    case 'deal.approved':
      requireBuyer(actor, s, 'approve the deal');
      requireStatus(s, ['deciding'], 'approve the deal');
      if (s.selectedQuoteId !== ev.quoteId) throw bad('Approve the selected offer only');
      return { ...s, approved: { quoteId: ev.quoteId, totalPaise: ev.totalPaise, at }, status: 'closing' };

    case 'agreement.issued':
      requireBuyer(actor, s, 'issue the agreement');
      requireStatus(s, ['closing'], 'issue the agreement');
      if (s.approved?.quoteId !== ev.quoteId) throw bad('Agreement must be for the approved quote');
      if (s.agreement) throw bad('Agreement already issued');
      requireEvidence(s, ev.evidenceId);
      return { ...s, agreement: { agreementId: ev.agreementId, quoteId: ev.quoteId, sha256: ev.sha256, tokenHash: ev.tokenHash, evidenceId: ev.evidenceId, otp: null, acceptedEvidenceId: null } };

    case 'agreement.otpissued':
      requireStatus(s, ['closing'], 'issue an OTP');
      if (!s.agreement || s.agreement.acceptedEvidenceId) throw bad('No open agreement');
      return { ...s, agreement: { ...s.agreement, otp: { hash: ev.otpHash, expiresAt: ev.expiresAt, failedAttempts: 0 } } };

    case 'agreement.otpfailed':
      if (!s.agreement?.otp) throw bad('No OTP issued');
      return { ...s, agreement: { ...s.agreement, otp: { ...s.agreement.otp, failedAttempts: s.agreement.otp.failedAttempts + 1 } } };

    case 'agreement.accepted':
      requireStatus(s, ['closing'], 'accept the agreement');
      if (!s.agreement || s.agreement.acceptedEvidenceId) throw bad('No open agreement');
      if (actor.kind !== 'dealer') throw new AppError('FORBIDDEN', 'Only the dealer accepts the agreement', 'Use the link sent to the dealer');
      requireEvidence(s, ev.evidenceId);
      return { ...s, agreement: { ...s.agreement, otp: null, acceptedEvidenceId: ev.evidenceId }, status: 'closed' };

    case 'payment.linkcreated':
      throw bad('Payment link is available after the dealer accepts the agreement');

    case 'case.cancelled':
      requireBuyer(actor, s, 'cancel the case');
      return { ...s, status: 'cancelled', cancelReason: ev.reason };
  }
}

/** Payment links are created after closing, so they are applied to closed cases too. */
export function applyPostClose(prev: CaseState, at: string, actor: Actor, ev: CaseEvent): CaseState {
  if (ev.type !== 'payment.linkcreated') throw bad(`Case is ${prev.status}`);
  if (prev.status !== 'closed') throw bad('Payment link is available after the dealer accepts the agreement');
  requireBuyer(actor, prev, 'create a payment link');
  return { ...prev, updatedAt: at, payment: { upiLink: ev.upiLink, amountPaise: ev.amountPaise, payeeUpiId: ev.payeeUpiId } };
}

export function reduce(prev: CaseState | null, caseId: string, at: string, actor: Actor, ev: CaseEvent): CaseState {
  if (prev && prev.status === 'closed' && ev.type === 'payment.linkcreated') return applyPostClose(prev, at, actor, ev);
  if (prev && prev.status === 'closed' && (ev.type === 'llm.used' || ev.type === 'evidence.added')) {
    return ev.type === 'evidence.added' ? { ...prev, evidence: { ...prev.evidence, [ev.evidence.evidenceId]: ev.evidence } } : prev;
  }
  return applyEvent(prev, caseId, at, actor, ev);
}

export type { Actor, CaseEvent, CaseDealer, ChecklistSpec, Evidence, ExtractedItem, Mandate, BuyerProfile };
