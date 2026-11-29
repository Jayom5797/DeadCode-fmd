import { Claim, Dealer as CoreDealer, Id, PaiseAmount, PaymentTerms, Quote, StateCode, Unit } from '@findmydeal/core';
import { z } from 'zod';

/**
 * Every change to a case is one event. Events are stored as hash-chained ledger entries
 * (core/ledger.ts); case state is the fold of its events (caseState.ts). Nothing else
 * mutates a case.
 */

export const EvidenceKind = z.enum([
  'transcript', 'upload', 'webSource', 'buyerAnswer', 'dealerMessage', 'callTranscript', 'outboundMessage', 'agreement', 'acceptance', 'providerPayload',
]);

export const Evidence = z.object({
  evidenceId: Id,
  kind: EvidenceKind,
  title: z.string().min(1),
  /** S3 key in the evidence bucket, when content is stored. */
  s3Key: z.string().optional(),
  url: z.url().optional(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  mimeType: z.string().optional(),
  /** Set for dealer messages, call transcripts and messages sent to a dealer. */
  dealerId: Id.optional(),
  at: z.iso.datetime(),
});

export const ExtractedItem = z.object({
  lineId: Id,
  itemName: z.string().min(1),
  searchQuery: z.string().min(1),
  /** Verbatim words from the transcript that mention the item. */
  quote: z.string().min(1),
  quantity: z.object({ value: z.number().int().positive(), unit: Unit, quote: z.string().min(1) }).nullable(),
  usage: z.object({ text: z.string().min(1), unitsCount: z.number().int().positive().nullable(), quote: z.string().min(1) }).nullable(),
});

export const ChecklistSpec = z.object({
  key: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
  label: z.string().min(1),
  whyItMatters: z.string().min(1),
  options: z.array(z.string().min(1)).max(12),
  sourceIds: z.array(Id).min(1),
});

export const BuyerProfile = z.object({
  businessName: z.string().min(1).max(120),
  stateCode: StateCode,
  city: z.string().min(1).max(80),
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).nullable(),
  /** Delivery address or area as the buyer typed it; told to dealers on calls for transport quotes. */
  address: z.string().max(200).nullable().optional(),
  /** Map label of the location, e.g. "Vasai West, Palghar, Maharashtra". */
  locationLabel: z.string().max(300).nullable().optional(),
});

export const CaseDealer = CoreDealer.extend({
  phoneE164: z.string().regex(/^\+[1-9]\d{7,14}$/).nullable(),
  address: z.string().nullable(),
  source: z.enum(['openStreetMap', 'googlePlaces', 'buyer', 'directory', 'webSearch']),
  sourceRef: z.string().nullable(),
  location: z.object({ lat: z.number(), lng: z.number() }).nullable(),
  /** Where the location came from, shown with distances, e.g. "Mumbai, Maharashtra (from the city name)". */
  locationLabel: z.string().max(300).nullable().optional(),
  /** Result of the WhatsApp lookup through the buyer's linked number; null/absent = not checked yet. */
  onWhatsApp: z.boolean().nullable().optional(),
  /** How a merchant-directory entry prefers to be contacted. */
  preferredChannel: z.enum(['whatsapp', 'call']).nullable().optional(),
});

export const LineMandate = z.object({ targetPaise: PaiseAmount, walkAwayPaise: PaiseAmount }).refine((m) => m.targetPaise <= m.walkAwayPaise, 'target must not exceed walk-away');

export const Mandate = z.object({
  lines: z.record(Id, LineMandate),
  maxDeliveryDays: z.number().int().positive().nullable(),
  allowCalls: z.boolean(),
  /** Buyer's own transporter rate for freight estimates; null = no estimates, ask dealers. */
  freightRatePaisePerKm: PaiseAmount.nullable(),
});

export const CallStatus = z.enum(['queued', 'ringing', 'in_progress', 'completed', 'failed', 'no_answer', 'voicemail']);
export type CallStatus = z.infer<typeof CallStatus>;
export const TERMINAL_CALL_STATUSES: readonly CallStatus[] = ['completed', 'failed', 'no_answer', 'voicemail'];

/** What the calling provider's own model reported. Shown labelled; not used for comparison. Numbers are kept only if they appear in the transcript. */
export const ReportedQuote = z.object({
  isAvailable: z.boolean().nullable(),
  unitPricePaise: PaiseAmount.nullable(),
  moq: z.number().int().positive().nullable(),
  deliveryDays: z.number().int().positive().nullable(),
  raw: z.record(z.string(), z.string()),
});
export type ReportedQuote = z.infer<typeof ReportedQuote>;
export const ChatAction = z.enum(['askMissing', 'askBestPrice', 'counter', 'thanks']);
export type ChatAction = z.infer<typeof ChatAction>;
export const ChatEndReason = z.enum(['quoteComplete', 'roundsExhausted', 'buyerStopped', 'replyLimit', 'failed']);
export type ChatEndReason = z.infer<typeof ChatEndReason>;
const e = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) => z.object({ type: z.literal(type), ...shape });

export const CaseEvent = z.discriminatedUnion('type', [
  e('case.opened', { ownerId: Id, buyer: BuyerProfile }),
  e('evidence.added', { evidence: Evidence }),
  e('request.captured', { transcript: z.string().min(1).max(4000), language: z.string().min(2).max(16), evidenceId: Id }),
  e('items.extracted', { items: z.array(ExtractedItem).min(1), evidenceIds: z.array(Id).min(1) }),
  e('checklist.researched', { lineId: Id, specs: z.array(ChecklistSpec).min(1), hsn: z.object({ code: z.string().regex(/^\d{4,8}$/), sourceIds: z.array(Id).min(1) }).nullable() }),
  e('observation.added', { lineId: Id, key: z.string().min(1), value: z.string().min(1), sourceId: Id }),
  e('item.updated', {
    lineId: Id,
    quantity: z.number().int().positive().optional(),
    unit: Unit.optional(),
    hsnCode: z.string().regex(/^\d{4,8}$/).optional(),
    /** GST rate the buyer confirmed (basis points), e.g. from an old bill or an accepted web suggestion. */
    gstRateBp: z.number().int().min(0).max(10_000).optional(),
    sourceId: Id,
  }),
  /** Buyer does not know the HSN; dealers are asked for HSN and GST rate instead. */
  e('hsn.skipped', { lineId: Id }),
  /** HSN (and GST rate, when stated) found on the web with verbatim evidence; needs the buyer's confirmation. */
  e('hsn.suggested', { lineId: Id, code: z.string().regex(/^\d{4,8}$/).nullable(), gstRateBp: z.number().int().min(0).max(10_000).nullable(), sourceIds: z.array(Id) }),
  /** label is required when the buyer adds a spec that research did not list. */
  e('spec.confirmed', { lineId: Id, key: z.string().regex(/^[a-z][a-zA-Z0-9]*$/), label: z.string().min(1).optional(), value: z.string().min(1), sourceId: Id }),
  e('requirement.confirmed', { requiredWithinDays: z.number().int().positive().nullable() }),
  e('dealer.added', { dealer: CaseDealer }),
  e('dealer.removed', { dealerId: Id }),
  /** Dealer position learned later, e.g. the dispatch place the dealer named on a call. */
  e('whatsapp.checked', { dealerId: Id, onWhatsApp: z.boolean() }),
  /** Buyer approval for the AI to carry the WhatsApp conversation with one dealer (within the mandate). */
  e('chat.started', { dealerId: Id }),
  e('chat.replied', { dealerId: Id, action: ChatAction, wording: z.enum(['ai', 'template']), evidenceId: Id }),
  e('chat.ended', { dealerId: Id, reason: ChatEndReason, detail: z.string().max(300).nullable() }),
  e('dealer.located', { dealerId: Id, location: z.object({ lat: z.number(), lng: z.number() }), label: z.string().min(1).max(300), evidenceId: Id }),
  e('mandate.set', { mandate: Mandate }),
  e('outreach.approved', { dealerIds: z.array(Id).min(1), channel: z.enum(['whatsapp', 'call']) }),
  e('outreach.sent', { dealerId: Id, channel: z.enum(['whatsapp', 'call']), messageId: z.string().min(1), evidenceId: Id }),
  e('outreach.failed', { dealerId: Id, reason: z.string().min(1) }),
  e('dealer.replied', { dealerId: Id, evidenceId: Id }),
  e('quote.recorded', { quote: Quote }),
  e('quote.followup', { dealerId: Id, missing: z.array(z.string().min(1)).min(1), evidenceId: Id }),
  e('claims.recorded', { claims: z.array(Claim).min(1) }),
  /** Verbal quote sent back to the dealer; reply "CONFIRM <code>" makes it a written quote. */
  e('confirmation.requested', { dealerId: Id, quoteId: Id, code: z.string().regex(/^\d{4}$/), evidenceId: Id }),
  e('counter.sent', { dealerId: Id, round: z.number().int().positive(), prices: z.record(Id, PaiseAmount), evidenceId: Id }),
  e('followup.sent', { dealerId: Id, evidenceId: Id }),
  e('call.queued', { quoteCallId: Id, dealerId: Id, provider: z.enum(['omnidimension', 'twilio']), language: z.enum(['hi', 'mr', 'en']) }),
  e('call.dispatched', { quoteCallId: Id, externalCallId: z.string().min(1).max(128), account: z.string().max(64).nullable() }),
  e('call.updated', {
    quoteCallId: Id,
    status: CallStatus,
    providerCallId: z.string().max(128).nullable().optional(),
    reported: ReportedQuote.nullable().optional(),
    recordingUrl: z.url().nullable().optional(),
    transcriptEvidenceId: Id.nullable().optional(),
    payloadEvidenceId: Id.nullable().optional(),
    reason: z.string().max(500).nullable().optional(),
  }),
  e('payee.recorded', { dealerId: Id, upiId: z.string().min(3), evidenceId: Id }),
  e('claim.resolved', { claimId: Id }),
  e('offer.selected', { quoteId: Id }),
  e('deal.approved', { quoteId: Id, totalPaise: PaiseAmount, ledgerHeadHash: z.string().regex(/^[0-9a-f]{64}$/) }),
  e('agreement.issued', { agreementId: Id, quoteId: Id, sha256: z.string().regex(/^[0-9a-f]{64}$/), tokenHash: z.string().regex(/^[0-9a-f]{64}$/), evidenceId: Id }),
  e('agreement.otpissued', { otpHash: z.string().regex(/^[0-9a-f]{64}$/), expiresAt: z.iso.datetime() }),
  e('agreement.otpfailed', {}),
  e('agreement.accepted', { evidenceId: Id }),
  e('payment.linkcreated', { upiLink: z.string().startsWith('upi://pay?'), amountPaise: PaiseAmount, payeeUpiId: z.string().min(3) }),
  e('llm.used', { purpose: z.string().min(1), inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() }),
  e('case.cancelled', { reason: z.string().min(1).max(500) }),
]);

export type Evidence = z.infer<typeof Evidence>;
export type ExtractedItem = z.infer<typeof ExtractedItem>;
export type ChecklistSpec = z.infer<typeof ChecklistSpec>;
export type BuyerProfile = z.infer<typeof BuyerProfile>;
export type CaseDealer = z.infer<typeof CaseDealer>;
export type Mandate = z.infer<typeof Mandate>;
export type CaseEvent = z.infer<typeof CaseEvent>;
export type CaseEventType = CaseEvent['type'];
export type PaymentTermsT = z.infer<typeof PaymentTerms>;

/** Who caused an event. Dealers act only through public agreement links or inbound messages. */
export const Actor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('buyer'), userId: Id }),
  z.object({ kind: z.literal('dealer'), dealerId: Id }),
  z.object({ kind: z.literal('system'), component: z.string().min(1) }),
]);
export type Actor = z.infer<typeof Actor>;
