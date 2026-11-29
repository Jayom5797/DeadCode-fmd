import { Claim, lineGstRate, Quote, Requirement, rupeesToPaise } from '@findmydeal/core';
import { QuoteExtraction } from '../interpretation/extractors';
import { CaseDealer, DEALER_CLAIM_PREFIX } from '../session/caseState';

export interface AssemblyContext {
  readonly requirement: Requirement;
  readonly dealer: CaseDealer;
  readonly quoteId: string;
  readonly source: Quote['source'];
  readonly evidenceIds: readonly string[];
}

export interface Assembly {
  /** Complete quote, or null when price, GST basis, delivery or payment is missing. */
  readonly quote: Quote | null;
  /** Human-readable fields still needed from the dealer. Freight alone does not block a quote. */
  readonly missing: readonly string[];
  readonly upiId: string | null;
}

const UNIT_WORD: Readonly<Record<'pcs' | 'set' | 'kg' | 'm' | 'box' | 'other', string>> = { pcs: 'piece', set: 'set', kg: 'kg', m: 'metre', box: 'box', other: 'unit stated' };

/** Turns grounded extraction into a core Quote. Written sources count as dealer-confirmed; calls do not. */
export function assembleQuote(x: QuoteExtraction, ctx: AssemblyContext): Assembly {
  const missing: string[] = [];
  const lines = ctx.requirement.lines.map((rl) => {
    const xl = x.lines.find((l) => l.lineId === rl.lineId);
    // A price in another unit (per metre for an order in pieces) is not comparable, and converting it would
    // need facts nobody stated (metres per piece). Ask the dealer for the price per ordered unit instead.
    const otherUnit = xl?.priceUnit && xl.priceUnit.value !== rl.unit ? xl.priceUnit.value : null;
    if (!xl || xl.unitPriceRupees === null) missing.push(`price for ${rl.itemName}`);
    else if (otherUnit) missing.push(`price per ${UNIT_WORD[rl.unit]} for ${rl.itemName} (you quoted ₹${xl.unitPriceRupees} per ${UNIT_WORD[otherUnit]})`);
    return {
      lineId: rl.lineId,
      unitPricePaise: xl && xl.unitPriceRupees !== null && !otherUnit ? rupeesToPaise(xl.unitPriceRupees) : null,
      offeredSpecs: Object.fromEntries(rl.specs.map((s) => [s.key, xl?.offeredSpecs.find((o) => o.key === s.key)?.value ?? null])),
      statedGstRateBp: xl?.gstRatePercent ? Math.round(xl.gstRatePercent.value * 100) : null,
    };
  });
  if (!x.priceBasis) missing.push('whether GST is included or extra');
  for (const l of lines) {
    const rl = ctx.requirement.lines.find((r) => r.lineId === l.lineId)!;
    try { lineGstRate(rl, { lineId: l.lineId, unitPricePaise: 0, offeredSpecs: {}, statedGstRateBp: l.statedGstRateBp }, ctx.quoteId); } catch { missing.push(`HSN code and GST rate for ${rl.itemName}`); }
  }
  if (!x.deliveryDays) missing.push('delivery time in days');
  if (!x.payment) missing.push('payment terms');
  if (!x.freight) missing.push('transport / freight charges');

  const complete = lines.every((l) => l.unitPricePaise !== null) && x.priceBasis && x.deliveryDays && x.payment;
  const quote = complete ? Quote.parse({
    quoteId: ctx.quoteId,
    dealer: { dealerId: ctx.dealer.dealerId, name: ctx.dealer.name, city: ctx.dealer.city, stateCode: ctx.dealer.stateCode },
    lines,
    priceBasis: x.priceBasis!.value,
    freight: !x.freight ? { kind: 'unknown' } : x.freight.kind === 'included' ? { kind: 'included' } : { kind: 'charged', amountPaise: rupeesToPaise(x.freight.amountRupees!) },
    deliveryDays: x.deliveryDays!.value,
    payment: { advancePercent: x.payment!.advancePercent, balanceDue: x.payment!.balanceDue, ...(x.payment!.netDays ? { netDays: x.payment!.netDays } : {}) },
    source: ctx.source,
    confirmation: ctx.source === 'callTranscript' ? 'unconfirmed' : 'dealerConfirmedInWriting',
    evidenceIds: [...ctx.evidenceIds],
  }) : null;
  return { quote, missing, upiId: x.upiId?.value ?? null };
}

/** What the dealer said on a call, as claims for the commitment check. */
export function claimsFromCall(x: QuoteExtraction, requirement: Requirement, dealerId: string, evidenceId: string, at: string, newId: () => string): Claim[] {
  const requirementUnit = (lineId: string): string | undefined => requirement.lines.find((l) => l.lineId === lineId)?.unit;
  const base = { quoteId: `${DEALER_CLAIM_PREFIX}${dealerId}`, source: { kind: 'call' as const, evidenceId, at } };
  const claims: Claim[] = [];
  // Prices in another unit than the order are not comparable claims (see assembleQuote).
  for (const l of x.lines) if (l.unitPriceRupees !== null && !(l.priceUnit && l.priceUnit.value !== requirementUnit(l.lineId))) claims.push({ ...base, claimId: newId(), field: 'unitPrice', lineId: l.lineId, valuePaise: rupeesToPaise(l.unitPriceRupees) });
  if (x.deliveryDays) claims.push({ ...base, claimId: newId(), field: 'deliveryDays', days: x.deliveryDays.value });
  if (x.freight) {
    claims.push({ ...base, claimId: newId(), field: 'freight', freight: x.freight.kind === 'included' ? { kind: 'included' } : { kind: 'charged', amountPaise: rupeesToPaise(x.freight.amountRupees!) } });
  }
  if (x.payment) {
    claims.push({ ...base, claimId: newId(), field: 'payment', payment: { advancePercent: x.payment.advancePercent, balanceDue: x.payment.balanceDue, ...(x.payment.netDays ? { netDays: x.payment.netDays } : {}) } });
  }
  return claims.map((c) => Claim.parse(c));
}
