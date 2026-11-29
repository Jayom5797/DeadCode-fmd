import { rupeesToPaise, sha256Hex } from '@findmydeal/core';
import { CallBrief, CallingProvider, CallLanguage, OmniWebhook, TwilioProvider, twilioCallTwiml, twilioQuestion, twilioThanksTwiml } from '../adapters/calling';
import { AppError } from '../errors';
import { ProcurementService } from './procurement';
import { numberAppearsIn, numbersIn } from '../interpretation/grounding';
import { buildCallBrief, deliveryLocationOf } from '../planning/callScript';
import { CaseService } from '../session/caseService';
import { CaseState, QuoteCall } from '../session/caseState';
import { Actor, CallStatus, CaseEvent, ReportedQuote } from '../session/events';
import { CaseRepository } from '../session/ports';

/** Calls per bulk request, spaced apart so trial limits are not hit and the API stays under its 29 s limit. */
export const MAX_BULK_CALLS = 5;
export const BULK_CALL_GAP_MS = 2000;

export interface CallSettings {
  /** Public app URL; webhooks are <base>/api/webhooks/*. */
  readonly baseUrl: () => Promise<string>;
  /** Shared secret; the OmniDimension webhook token is derived from it. */
  readonly secret: () => Promise<string>;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** Spec-facing view of one call (field names as in docs/CALLING_SETUP.md). */
export interface QuoteCallView {
  readonly id: string;
  readonly procurement_request_id: string;
  readonly dealer_id: string;
  readonly dealer_name: string;
  readonly dealer_phone: string | null;
  readonly provider: QuoteCall['provider'];
  readonly account: string | null;
  readonly external_call_id: string | null;
  readonly call_status: CallStatus;
  readonly is_available: boolean | null;
  readonly unit_price: number | null;
  readonly currency: 'INR';
  readonly moq: number | null;
  readonly delivery_days: number | null;
  readonly transcript_evidence_id: string | null;
  readonly recording_url: string | null;
  readonly raw_webhook_payload_evidence_ids: readonly string[];
  readonly reason: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const OMNI_STATUS: Record<string, CallStatus> = {
  'completed': 'completed', 'no-answer': 'no_answer', 'busy': 'no_answer', 'failed': 'failed', 'voicemail_detected': 'voicemail', 'canceled': 'failed', 'cancelled': 'failed',
};
const TWILIO_STATUS: Record<string, CallStatus> = {
  'queued': 'queued', 'initiated': 'queued', 'ringing': 'ringing', 'in-progress': 'in_progress', 'answered': 'in_progress', 'completed': 'completed', 'busy': 'no_answer', 'no-answer': 'no_answer', 'failed': 'failed', 'canceled': 'failed',
};

type Ev = CaseEvent;
const SYSTEM: Actor = { kind: 'system', component: 'calling-webhook' };

/**
 * Outbound quote calls: dispatch (single and bulk), provider webhooks, and turning a call into a
 * quote. The call transcript is read by our own grounded extraction (ingestCallTranscript), so a
 * verbal quote is recorded as "unconfirmed" and must be confirmed in writing before approval.
 */
export class QuoteCallService {
  constructor(
    private readonly cases: CaseService,
    private readonly repo: CaseRepository,
    private readonly procurement: ProcurementService,
    private readonly provider: CallingProvider,
    private readonly s: CallSettings,
  ) {}

  /** POST /api/quotes/call */
  async call(caseId: string, actor: Actor, dealerId: string, language: CallLanguage): Promise<QuoteCallView> {
    let state = await this.cases.get(caseId, actor);
    if (!state.requirement) throw new AppError('INVALID_TRANSITION', 'Confirm the requirement first', 'Finish the specification questions');
    const dealer = state.dealers[dealerId];
    if (!dealer) throw new AppError('NOT_FOUND', 'Unknown dealer', 'Add the dealer to this purchase first');
    if (!dealer.phoneE164) throw new AppError('VALIDATION', `${dealer.name} has no phone number`, 'Add the dealer\'s phone number with country code');
    const quoteCallId = this.cases.newId('call');
    // outreach.approved enforces the buyer's mandate (allowCalls).
    state = await this.cases.dispatch(caseId, actor, [
      { type: 'outreach.approved', dealerIds: [dealerId], channel: 'call' },
      { type: 'call.queued', quoteCallId, dealerId, provider: this.provider.name, language },
    ]);
    const brief: CallBrief = buildCallBrief(state.requirement!, { caseId, quoteCallId, toE164: dealer.phoneE164, dealerName: dealer.name, buyerName: state.buyer.businessName, language, deliveryLocation: deliveryLocationOf(state.buyer) });
    try {
      const r = await this.provider.dispatch(brief);
      const ev = await this.cases.storeTextEvidence(caseId, 'outboundMessage', `AI quote call to ${dealer.name} (${r.provider}${r.account ? ` ${r.account}` : ''})`,
        `${brief.disclosure}\n\nAsked for: ${brief.quantity}\n${brief.specifications}\nAvailability, price per unit, minimum order quantity, delivery days, GST, transport, payment terms.`, { dealerId });
      state = await this.cases.dispatch(caseId, actor, [
        ev,
        { type: 'outreach.sent', dealerId, channel: 'call', messageId: r.externalCallId, evidenceId: ev.evidence.evidenceId },
        { type: 'call.dispatched', quoteCallId, externalCallId: r.externalCallId, account: r.account },
      ]);
      await this.repo.putIndex('callRef', `${r.provider}:${r.externalCallId}`, caseId, quoteCallId);
    } catch (e) {
      const reason = e instanceof AppError ? `${e.message}. ${e.action}` : (e as Error).message;
      state = await this.cases.dispatch(caseId, actor, [
        { type: 'outreach.failed', dealerId, reason },
        { type: 'call.updated', quoteCallId, status: 'failed', reason },
      ]);
    }
    return toView(state, state.calls[quoteCallId]);
  }

  /** POST /api/quotes/call-bulk: one call per dealer, spaced apart; one failure does not stop the rest. */
  async callBulk(caseId: string, actor: Actor, dealerIds: readonly string[], language: CallLanguage): Promise<{ initiated: number; failed: number; calls: (QuoteCallView | { dealer_id: string; error: string })[] }> {
    const ids = [...new Set(dealerIds)];
    if (!ids.length || ids.length > MAX_BULK_CALLS) throw new AppError('VALIDATION', `Choose 1 to ${MAX_BULK_CALLS} dealers per batch`, 'Select fewer dealers and call the rest in another batch');
    const sleep = this.s.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
    const calls: (QuoteCallView | { dealer_id: string; error: string })[] = [];
    for (const [i, dealerId] of ids.entries()) {
      if (i > 0) await sleep(BULK_CALL_GAP_MS);
      try { calls.push(await this.call(caseId, actor, dealerId, language)); } catch (e) {
        calls.push({ dealer_id: dealerId, error: e instanceof AppError ? `${e.message}. ${e.action}` : (e as Error).message });
      }
    }
    const initiated = calls.filter((c) => 'call_status' in c && c.call_status !== 'failed').length;
    return { initiated, failed: calls.length - initiated, calls };
  }

  /** Secret token in the OmniDimension webhook URL (OmniDimension does not sign webhooks). */
  async omniWebhookToken(): Promise<string> {
    return (await sha256Hex(`omnidimension-webhook:${await this.s.secret()}`)).slice(0, 40);
  }

  async omniWebhookUrl(): Promise<string> {
    return `${(await this.s.baseUrl()).replace(/\/$/, '')}/api/webhooks/omnidimension?token=${await this.omniWebhookToken()}`;
  }

  /** POST /api/webhooks/omnidimension. Answers fast; duplicates (same call_id) are ignored. */
  async omniWebhook(token: string | undefined, body: unknown): Promise<{ ok: true; ignored?: string }> {
    if (!token || token !== (await this.omniWebhookToken())) throw new AppError('FORBIDDEN', 'Invalid webhook token', 'Use the webhook URL FindMyDeal sets on each call');
    const parsed = OmniWebhook.safeParse(body);
    if (!parsed.success) throw new AppError('VALIDATION', 'Webhook body is not an OmniDimension call payload', 'Check the post-call webhook settings');
    const p = parsed.data;
    const ref = await this.locate('omnidimension', p.metadata, p.call_request_id);
    if (!ref) return { ok: true, ignored: 'unknown call' };
    const { caseId, quoteCallId, state } = ref;
    const call = state.calls[quoteCallId];
    if (call.providerCallIds.includes(String(p.call_id))) return { ok: true, ignored: 'duplicate' };

    const transcript = p.call_report?.full_conversation?.trim()
      || (p.call_report?.interactions ?? []).flatMap((x) => [x.bot_response ? `Agent: ${x.bot_response}` : '', x.user_query ? `Dealer: ${x.user_query}` : '']).filter(Boolean).join('\n');
    const status = OMNI_STATUS[p.call_status] ?? 'failed';
    const recording = typeof p.recording_url === 'string' ? p.recording_url : typeof p.call_report?.recording_url === 'string' ? p.call_report.recording_url : null;
    const payloadEv = await this.cases.storeTextEvidence(caseId, 'providerPayload', `OmniDimension call report (${p.call_status})`, JSON.stringify(body, null, 2), { dealerId: call.dealerId });
    const reported = reportedFrom(p.call_report?.extracted_variables, transcript);
    const reason = status === 'completed' ? null : (typeof p.hangup_reason === 'string' ? p.hangup_reason : p.call_status);
    await this.finish(caseId, state, quoteCallId, status, String(p.call_id), transcript, { payloadEvidenceId: payloadEv, recordingUrl: recording, reported, reason });
    return { ok: true };
  }

  /** POST /api/webhooks/twilio/twiml: what Twilio says and asks once the dealer answers. */
  async twilioTwiml(twilioProvider: TwilioProvider, req: TwilioRequest): Promise<string> {
    const { state, quoteCallId, language } = await this.twilioRef(twilioProvider, req);
    const brief = buildCallBrief(state.requirement!, { caseId: state.caseId, quoteCallId, toE164: '', dealerName: '', buyerName: state.buyer.businessName, language, deliveryLocation: deliveryLocationOf(state.buyer) });
    const gatherUrl = `${(await this.s.baseUrl()).replace(/\/$/, '')}/api/webhooks/twilio/gather?ref=${encodeURIComponent(req.query.ref ?? '')}`;
    return twilioCallTwiml(brief.disclosure, twilioQuestion(brief), language, gatherUrl);
  }

  /** POST /api/webhooks/twilio/gather: the dealer's spoken answer becomes the call transcript. */
  async twilioGather(twilioProvider: TwilioProvider, req: TwilioRequest): Promise<string> {
    const { state, quoteCallId, language } = await this.twilioRef(twilioProvider, req);
    const speech = (req.params.SpeechResult ?? '').trim();
    const brief = buildCallBrief(state.requirement!, { caseId: state.caseId, quoteCallId, toE164: '', dealerName: '', buyerName: state.buyer.businessName, language, deliveryLocation: deliveryLocationOf(state.buyer) });
    const transcript = speech ? `Agent: ${brief.disclosure} ${twilioQuestion(brief)}\nDealer: ${speech}` : '';
    await this.finish(state.caseId, state, quoteCallId, speech ? 'in_progress' : 'no_answer', req.params.CallSid ?? null, transcript, { reason: speech ? null : 'Dealer did not answer the question' });
    return twilioThanksTwiml(language);
  }

  /** POST /api/webhooks/twilio/status: call progress and recording. */
  async twilioStatus(twilioProvider: TwilioProvider, req: TwilioRequest): Promise<{ ok: true }> {
    const { state, quoteCallId } = await this.twilioRef(twilioProvider, req);
    const recordingUrl = req.params.RecordingUrl ? `${req.params.RecordingUrl}.mp3` : null;
    const status = req.params.CallStatus ? TWILIO_STATUS[req.params.CallStatus] : undefined;
    if (!status && !recordingUrl) return { ok: true };
    const call = state.calls[quoteCallId];
    // Speech already turned the call into a transcript; a final "completed" closes it.
    const ev: Ev = { type: 'call.updated', quoteCallId, status: status ?? call.status, ...(recordingUrl ? { recordingUrl } : {}), ...(status && status !== 'completed' && TERMINAL(status) ? { reason: `Twilio: ${req.params.CallStatus}` } : {}) };
    await this.safeDispatch(state.caseId, [ev]);
    return { ok: true };
  }

  // ---------- internals ----------

  private async finish(
    caseId: string, state: CaseState, quoteCallId: string, status: CallStatus, providerCallId: string | null, transcript: string,
    extra: { payloadEvidenceId?: Extract<Ev, { type: 'evidence.added' }>; recordingUrl?: string | null; reported?: ReportedQuote | null; reason?: string | null },
  ): Promise<void> {
    const call = state.calls[quoteCallId];
    const events: Ev[] = extra.payloadEvidenceId ? [extra.payloadEvidenceId] : [];
    let transcriptEvidenceId: string | null = null;
    let reason = extra.reason ?? null;
    if (transcript.length >= 20) {
      try {
        const next = await this.procurement.ingestCallTranscript(caseId, SYSTEM, call.dealerId, transcript);
        transcriptEvidenceId = Object.values(next.evidence).filter((e) => e.kind === 'callTranscript' && e.dealerId === call.dealerId).sort((a, b) => a.at.localeCompare(b.at)).pop()?.evidenceId ?? null;
      } catch (e) {
        // Keep the transcript even when the quote could not be read from it; the buyer sees why.
        const ev = await this.cases.storeTextEvidence(caseId, 'callTranscript', `Call with ${state.dealers[call.dealerId]?.name ?? 'dealer'}`, transcript, { dealerId: call.dealerId });
        events.push(ev);
        transcriptEvidenceId = ev.evidence.evidenceId;
        reason = `Quote could not be read automatically: ${e instanceof AppError ? e.message : (e as Error).message}. Read the transcript and save the call notes yourself.`;
      }
    }
    events.push({
      type: 'call.updated',
      quoteCallId,
      status,
      providerCallId,
      transcriptEvidenceId,
      payloadEvidenceId: extra.payloadEvidenceId?.evidence.evidenceId ?? null,
      ...(extra.recordingUrl !== undefined ? { recordingUrl: extra.recordingUrl } : {}),
      ...(extra.reported !== undefined ? { reported: extra.reported } : {}),
      reason,
    });
    await this.safeDispatch(caseId, events);
  }

  /** Webhooks can arrive after the purchase moved on (closed, cancelled); they are logged, not errors. */
  private async safeDispatch(caseId: string, events: Ev[]): Promise<void> {
    try {
      await this.cases.dispatch(caseId, SYSTEM, events);
    } catch (e) {
      if (e instanceof AppError && e.code === 'INVALID_TRANSITION') {
        console.warn(JSON.stringify({ level: 'warn', msg: 'call update ignored', caseId, reason: e.message }));
        return;
      }
      throw e;
    }
  }

  private async locate(provider: 'omnidimension' | 'twilio', metadata: Record<string, unknown> | null | undefined, externalId: unknown): Promise<{ caseId: string; quoteCallId: string; state: CaseState } | null> {
    let caseId = typeof metadata?.case_id === 'string' ? metadata.case_id : null;
    let quoteCallId = typeof metadata?.quote_call_id === 'string' ? metadata.quote_call_id : null;
    if ((!caseId || !quoteCallId) && externalId !== null && externalId !== undefined) {
      const hit = (await this.repo.findIndex('callRef', `${provider}:${String(externalId)}`))[0];
      if (hit) { caseId = hit.caseId; quoteCallId = hit.ref; }
    }
    if (!caseId || !quoteCallId) return null;
    const state = await this.loadAsSystem(caseId);
    if (!state?.calls[quoteCallId]) return null;
    return { caseId, quoteCallId, state };
  }

  private async twilioRef(twilioProvider: TwilioProvider, req: TwilioRequest): Promise<{ state: CaseState; quoteCallId: string; language: CallLanguage }> {
    if (!(await twilioProvider.verify(req.signature, req.url, req.params))) throw new AppError('FORBIDDEN', 'Invalid Twilio signature', 'Requests must come from Twilio');
    const m = /^([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)\.(hi|mr|en)$/.exec(req.query.ref ?? '');
    if (!m) throw new AppError('VALIDATION', 'Missing call reference', 'Twilio webhook URL must include ref');
    const state = await this.loadAsSystem(m[1]);
    if (!state?.calls[m[2]] || !state.requirement) throw new AppError('NOT_FOUND', 'Call not found', 'Ignore');
    return { state, quoteCallId: m[2], language: m[3] as CallLanguage };
  }

  private async loadAsSystem(caseId: string): Promise<CaseState | null> {
    const chain = await this.repo.loadChain(caseId);
    if (!chain.length) return null;
    const ownerId = (chain[0].payload as { event: { ownerId: string } }).event.ownerId;
    return this.cases.get(caseId, { kind: 'buyer', userId: ownerId });
  }
}

export interface TwilioRequest {
  /** Exact public URL Twilio requested, including the query string (needed for signature validation). */
  readonly url: string;
  readonly signature: string | undefined;
  readonly params: Record<string, string>;
  readonly query: Record<string, string | undefined>;
}

const TERMINAL = (s: CallStatus): boolean => s === 'failed' || s === 'no_answer' || s === 'voicemail' || s === 'completed';

/**
 * The provider's extracted variables, kept only where they can be checked: numbers must appear in
 * the transcript. Everything stays labelled "reported by the call agent".
 */
export function reportedFrom(vars: Record<string, unknown> | undefined, transcript: string): ReportedQuote | null {
  if (!vars) return null;
  const raw = Object.fromEntries(Object.entries(vars).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '').map(([k, v]) => [k, String(v).slice(0, 300)]));
  if (!Object.keys(raw).length) return null;
  const num = (k: string): number | null => {
    const ns = raw[k] ? numbersIn(raw[k]) : [];
    if (ns.length !== 1) return null;
    const n = Number(ns[0]);
    return numberAppearsIn(n, transcript) ? n : null;
  };
  const avail = raw.is_available?.toLowerCase();
  const price = num('unit_price');
  const int = (n: number | null): number | null => (n !== null && Number.isInteger(n) && n > 0 ? n : null);
  let unitPricePaise: number | null = null;
  if (price !== null) { try { unitPricePaise = rupeesToPaise(price); } catch { unitPricePaise = null; } }
  return {
    isAvailable: avail ? (/^(yes|haan|ha|available|true)/.test(avail) ? true : /^(no|nahi|not|false)/.test(avail) ? false : null) : null,
    unitPricePaise,
    moq: int(num('moq')),
    deliveryDays: int(num('delivery_days')),
    raw,
  };
}

export function toView(state: CaseState, c: QuoteCall): QuoteCallView {
  const d = state.dealers[c.dealerId];
  return {
    id: c.quoteCallId,
    procurement_request_id: state.caseId,
    dealer_id: c.dealerId,
    dealer_name: d?.name ?? '',
    dealer_phone: d?.phoneE164 ?? null,
    provider: c.provider,
    account: c.account,
    external_call_id: c.externalCallId,
    call_status: c.status,
    is_available: c.reported?.isAvailable ?? null,
    unit_price: c.reported?.unitPricePaise !== null && c.reported?.unitPricePaise !== undefined ? c.reported.unitPricePaise / 100 : null,
    currency: 'INR',
    moq: c.reported?.moq ?? null,
    delivery_days: c.reported?.deliveryDays ?? null,
    transcript_evidence_id: c.transcriptEvidenceId,
    recording_url: c.recordingUrl,
    raw_webhook_payload_evidence_ids: c.payloadEvidenceIds,
    reason: c.reason,
    created_at: c.createdAt,
    updated_at: c.updatedAt,
  };
}
