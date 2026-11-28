import { Claim, FreightTerms, PaymentTerms, Quote } from './schemas';

export interface ClaimCheck {
  readonly claimId: string;
  readonly field: Claim['field'];
  readonly lineId?: string;
  readonly status: 'consistent' | 'conflict';
  readonly claimed: unknown;
  readonly quoted: unknown;
}

const samePayment = (a: PaymentTerms, b: PaymentTerms): boolean =>
  a.advancePercent === b.advancePercent && a.balanceDue === b.balanceDue && a.netDays === b.netDays;

const sameFreight = (a: FreightTerms, b: FreightTerms): boolean =>
  a.kind === b.kind && ('amountPaise' in a ? a.amountPaise : null) === ('amountPaise' in b ? b.amountPaise : null);

/** Compares each thing the dealer said (call, chat, document) with the quote being finalised. */
export function checkClaims(quote: Quote, claims: readonly Claim[]): ClaimCheck[] {
  return claims.filter((c) => c.quoteId === quote.quoteId).map((c): ClaimCheck => {
    switch (c.field) {
      case 'unitPrice': {
        const quoted = quote.lines.find((l) => l.lineId === c.lineId)?.unitPricePaise ?? null;
        return { claimId: c.claimId, field: c.field, lineId: c.lineId, claimed: c.valuePaise, quoted, status: quoted === c.valuePaise ? 'consistent' : 'conflict' };
      }
      case 'freight':
        return { claimId: c.claimId, field: c.field, claimed: c.freight, quoted: quote.freight, status: sameFreight(c.freight, quote.freight) ? 'consistent' : 'conflict' };
      case 'deliveryDays':
        return { claimId: c.claimId, field: c.field, claimed: c.days, quoted: quote.deliveryDays, status: c.days === quote.deliveryDays ? 'consistent' : 'conflict' };
      case 'payment':
        return { claimId: c.claimId, field: c.field, claimed: c.payment, quoted: quote.payment, status: samePayment(c.payment, quote.payment) ? 'consistent' : 'conflict' };
    }
  });
}

export type FinalizeBlocker =
  | { readonly kind: 'notConfirmedInWriting' }
  | { readonly kind: 'freightUnknown' }
  | { readonly kind: 'unresolvedConflict'; readonly claimId: string; readonly field: Claim['field'] };

/**
 * A quote can be finalised only when the dealer has confirmed it in writing, freight is
 * known, and every conflicting claim has been explicitly resolved by the buyer.
 */
export function finalizeBlockers(quote: Quote, claims: readonly Claim[], resolvedClaimIds: ReadonlySet<string>): FinalizeBlocker[] {
  const blockers: FinalizeBlocker[] = [];
  if (quote.confirmation !== 'dealerConfirmedInWriting') blockers.push({ kind: 'notConfirmedInWriting' });
  if (quote.freight.kind === 'unknown') blockers.push({ kind: 'freightUnknown' });
  for (const c of checkClaims(quote, claims)) {
    if (c.status === 'conflict' && !resolvedClaimIds.has(c.claimId)) blockers.push({ kind: 'unresolvedConflict', claimId: c.claimId, field: c.field });
  }
  return blockers;
}
