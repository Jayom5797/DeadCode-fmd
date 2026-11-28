import { z } from 'zod';

/** Two-digit GST state code, e.g. 27 = Maharashtra, 24 = Gujarat. */
export const StateCode = z.string().regex(/^\d{2}$/, 'GST state code must be 2 digits');
export const Id = z.string().min(1).max(128);
export const PaiseAmount = z.number().int().nonnegative();
/** GST rate in basis points (1800 = 18%). */
export const BasisPointsRate = z.number().int().min(0).max(10_000);
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

// ---------- Requirement ----------

export const SpecStatus = z.enum(['confirmed', 'needsConfirmation', 'missing']);

/** One specification attribute. A value is present exactly when status is not "missing". */
export const SpecAttribute = z.object({
  key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*$/, 'camelCase key'),
  label: z.string().min(1),
  value: z.string().min(1).nullable(),
  status: SpecStatus,
  /** Evidence ids (research source, bill, photo, buyer answer) this value came from. */
  sourceIds: z.array(Id),
}).superRefine((a, ctx) => {
  if ((a.status === 'missing') !== (a.value === null)) {
    ctx.addIssue({ code: 'custom', message: 'value must be null exactly when status is "missing"', path: ['value'] });
  }
  if (a.status !== 'missing' && a.sourceIds.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'a value needs at least one source', path: ['sourceIds'] });
  }
});

export const Unit = z.enum(['pcs', 'set', 'kg', 'm', 'box']);

export const RequirementLine = z.object({
  lineId: Id,
  itemName: z.string().min(1),
  /** HSN code (4 to 8 digits); null when the buyer does not know it and dealers are asked instead. */
  hsnCode: z.string().regex(/^\d{4,8}$/).nullable(),
  /** GST rate the buyer confirmed for this item (from their bill or a cited web source); null = not known yet. */
  gstRateBp: BasisPointsRate.nullable().default(null),
  quantity: z.number().int().positive(),
  unit: Unit,
  specs: z.array(SpecAttribute).min(1),
});

export const Requirement = z.object({
  requirementId: Id,
  buyer: z.object({ businessName: z.string().min(1), stateCode: StateCode }),
  lines: z.array(RequirementLine).min(1),
  /** Buyer's deadline. null means the buyer gave none; delivery is then scored relative to the fastest offer. */
  requiredWithinDays: z.number().int().positive().nullable(),
});

// ---------- Commercial terms ----------

export const PaymentTerms = z.object({
  advancePercent: z.number().int().min(0).max(100),
  balanceDue: z.enum(['onDelivery', 'beforeDispatch', 'netDays', 'notApplicable']),
  netDays: z.number().int().positive().optional(),
}).superRefine((p, ctx) => {
  if ((p.balanceDue === 'netDays') !== (p.netDays !== undefined)) {
    ctx.addIssue({ code: 'custom', message: 'netDays is required exactly when balanceDue is "netDays"', path: ['netDays'] });
  }
  if ((p.advancePercent === 100) !== (p.balanceDue === 'notApplicable')) {
    ctx.addIssue({ code: 'custom', message: 'balanceDue is "notApplicable" exactly when advance is 100%', path: ['balanceDue'] });
  }
});

export const FreightTerms = z.discriminatedUnion('kind', [
  /** Dealer says delivery is included in the unit price. */
  z.object({ kind: z.literal('included') }),
  /** Dealer quoted a freight amount (exclusive of GST). */
  z.object({ kind: z.literal('charged'), amountPaise: PaiseAmount }),
  /** FindMyDeal estimated freight; never presented as a dealer figure. */
  z.object({ kind: z.literal('estimated'), amountPaise: PaiseAmount, basis: z.string().min(1) }),
  /** Not known yet: the quote cannot be compared until resolved. */
  z.object({ kind: z.literal('unknown') }),
]);

export const PriceBasis = z.enum(['exclusiveOfGst', 'inclusiveOfGst']);

// ---------- Dealer and quote ----------

export const Dealer = z.object({
  dealerId: Id,
  name: z.string().min(1),
  city: z.string().min(1),
  stateCode: StateCode,
});

export const QuoteSource = z.enum(['writtenDocument', 'whatsappText', 'callTranscript']);
export const QuoteConfirmation = z.enum(['dealerConfirmedInWriting', 'unconfirmed']);

export const QuoteLine = z.object({
  lineId: Id,
  unitPricePaise: PaiseAmount,
  /** Spec values the dealer stated, keyed by SpecAttribute.key; null = asked but not stated. */
  offeredSpecs: z.record(z.string(), z.string().min(1).nullable()),
  /** GST rate the dealer stated in writing or on a call; used when the buyer has no rate for the item. */
  statedGstRateBp: BasisPointsRate.nullable().default(null),
});

export const Quote = z.object({
  quoteId: Id,
  dealer: Dealer,
  lines: z.array(QuoteLine).min(1),
  priceBasis: PriceBasis,
  freight: FreightTerms,
  deliveryDays: z.number().int().positive(),
  payment: PaymentTerms,
  source: QuoteSource,
  /** A quote built from a call stays "unconfirmed" until the dealer confirms it in writing. */
  confirmation: QuoteConfirmation,
  evidenceIds: z.array(Id).min(1),
});

// ---------- Claims (what was said, for the commitment check) ----------

const ClaimSource = z.object({
  kind: z.enum(['call', 'whatsapp', 'document']),
  evidenceId: Id,
  at: z.iso.datetime(),
});

const claimBase = { claimId: Id, quoteId: Id, source: ClaimSource };

export const Claim = z.discriminatedUnion('field', [
  z.object({ ...claimBase, field: z.literal('unitPrice'), lineId: Id, valuePaise: PaiseAmount }),
  z.object({ ...claimBase, field: z.literal('freight'), freight: FreightTerms }),
  z.object({ ...claimBase, field: z.literal('deliveryDays'), days: z.number().int().positive() }),
  z.object({ ...claimBase, field: z.literal('payment'), payment: PaymentTerms }),
]);

// ---------- Ledger ----------

export const LedgerEntry = z.object({
  seq: z.number().int().nonnegative(),
  at: z.iso.datetime(),
  type: z.string().regex(/^[a-z]+(\.[a-z]+)*$/, 'dotted lowercase type, e.g. quote.received'),
  payload: z.unknown(),
  evidenceIds: z.array(Id),
  prevHash: Sha256Hex,
  hash: Sha256Hex,
});

export type SpecStatus = z.infer<typeof SpecStatus>;
export type SpecAttribute = z.infer<typeof SpecAttribute>;
export type RequirementLine = z.infer<typeof RequirementLine>;
export type Requirement = z.infer<typeof Requirement>;
export type PaymentTerms = z.infer<typeof PaymentTerms>;
export type FreightTerms = z.infer<typeof FreightTerms>;
export type Dealer = z.infer<typeof Dealer>;
export type QuoteLine = z.infer<typeof QuoteLine>;
export type Quote = z.infer<typeof Quote>;
export type Claim = z.infer<typeof Claim>;
export type LedgerEntry = z.infer<typeof LedgerEntry>;
