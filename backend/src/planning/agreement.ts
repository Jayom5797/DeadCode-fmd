import { formatInr, LandedCost, PaymentTerms, Quote, Requirement, sha256Hex } from '@findmydeal/core';

export interface AgreementInput {
  readonly agreementId: string;
  readonly issuedAt: string;
  readonly requirement: Requirement;
  readonly buyer: { readonly businessName: string; readonly city: string };
  readonly quote: Quote;
  readonly cost: LandedCost;
  readonly dealerPhone: string | null;
  readonly ledgerHeadHash: string;
  readonly conditions: readonly string[];
}

export function describePayment(p: PaymentTerms): string {
  const balance = {
    onDelivery: 'balance on delivery',
    beforeDispatch: 'balance before dispatch',
    netDays: `balance within ${p.netDays} days of delivery`,
    notApplicable: '',
  }[p.balanceDue];
  return p.advancePercent === 100 ? '100% advance' : `${p.advancePercent}% advance, ${balance}`;
}

/**
 * Plain-text purchase agreement. Deterministic: the same inputs always give the same text and hash.
 * Electronic acceptance relies on IT Act 2000 s.10A; the template needs legal review before
 * production use (pending, see docs/PENDING.md).
 */
export function renderAgreement(a: AgreementInput): string {
  const lines = a.requirement.lines.map((rl, i) => {
    const cl = a.cost.lines.find((l) => l.lineId === rl.lineId)!;
    const specs = rl.specs.map((s) => `${s.label}: ${s.value}`).join('; ');
    return `  ${i + 1}. ${rl.itemName} (HSN ${rl.hsnCode ?? 'as stated by supplier'}, GST ${cl.rateBp / 100}%) - ${rl.quantity} ${rl.unit} x ${formatInr(cl.unitPaise)} = ${formatInr(cl.taxablePaise)}\n     Specification: ${specs}`;
  });
  const g = a.cost.gst;
  const tax = a.cost.supplyType === 'intraState' ? `CGST ${formatInr(g.cgst)} + SGST ${formatInr(g.sgst)}` : `IGST ${formatInr(g.igst)}`;
  const freight = a.quote.freight.kind === 'included' ? 'Included in price' : formatInr(a.cost.freightPaise) + (a.cost.freightIsEstimate ? ' (ESTIMATE, to be confirmed)' : '');
  return [
    'PURCHASE AGREEMENT',
    `Agreement ID: ${a.agreementId}`,
    `Issued: ${a.issuedAt}`,
    '',
    `Buyer: ${a.buyer.businessName}, ${a.buyer.city}`,
    `Supplier: ${a.quote.dealer.name}, ${a.quote.dealer.city}${a.dealerPhone ? ` (${a.dealerPhone})` : ''}`,
    '',
    'Goods:',
    ...lines,
    '',
    `Freight: ${freight}`,
    `GST: ${tax}`,
    `Total payable: ${formatInr(a.cost.totalPaise)}`,
    `Delivery: within ${a.quote.deliveryDays} days of order`,
    `Payment: ${describePayment(a.quote.payment)}`,
    ...(a.conditions.length ? ['Conditions:', ...a.conditions.map((c) => `  - ${c}`)] : []),
    '',
    'Terms:',
    '  - Goods must match the specification above. Non-matching goods may be rejected.',
    '  - Prices are as per the supplier\'s quotation referenced in the deal record.',
    '  - The supplier accepts this agreement electronically by OTP sent to the phone number above.',
    '',
    `Deal record reference (ledger hash): ${a.ledgerHeadHash}`,
  ].join('\n');
}

export async function agreementHash(text: string): Promise<string> {
  return sha256Hex(text);
}
