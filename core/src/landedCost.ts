import { DomainError } from './errors';
import { BasisPoints, Paise, removeBasisPoints } from './money';
import { Quote, QuoteLine, Requirement, RequirementLine } from './schemas';
import { addGst, computeGst, GST_RATES_BY_HSN, GstBreakup, NO_GST, SupplyType, supplyTypeFor } from './tax';

export interface LandedLine {
  readonly lineId: string;
  readonly quantity: number;
  /** Unit price exclusive of GST. For inclusive quotes, derived per unit and rounded half-up. */
  readonly unitPaise: Paise;
  readonly taxablePaise: Paise;
  readonly rateBp: BasisPoints;
  readonly gst: GstBreakup;
}

export interface LandedCost {
  readonly quoteId: string;
  readonly supplyType: SupplyType;
  readonly lines: readonly LandedLine[];
  readonly freightPaise: Paise;
  readonly freightGst: GstBreakup;
  readonly freightIsEstimate: boolean;
  readonly taxablePaise: Paise;
  readonly gst: GstBreakup;
  readonly totalPaise: Paise;
}

/**
 * Total cost to the buyer's door for one quote.
 *
 * Freight billed by the dealer on the same invoice is treated as part of a composite
 * supply and taxed at the rate of the principal supply (CGST Act 2017, s.8(a)); the
 * principal supply is taken as the line with the highest taxable value.
 */
export function landedCost(req: Requirement, quote: Quote): LandedCost {
  const supplyType = supplyTypeFor(quote.dealer.stateCode, req.buyer.stateCode);

  const lines = req.lines.map((rl): LandedLine => {
    const ql = quote.lines.find((l) => l.lineId === rl.lineId);
    if (!ql) throw new DomainError('LINE_NOT_QUOTED', `Quote ${quote.quoteId} has no price for ${rl.itemName}`, { quoteId: quote.quoteId, lineId: rl.lineId });
    const rateBp = lineGstRate(rl, ql, quote.quoteId);
    const unitPaise = quote.priceBasis === 'inclusiveOfGst' ? removeBasisPoints(ql.unitPricePaise, rateBp) : ql.unitPricePaise;
    const taxablePaise = unitPaise * rl.quantity;
    return { lineId: rl.lineId, quantity: rl.quantity, unitPaise, taxablePaise, rateBp, gst: computeGst(taxablePaise, rateBp, supplyType) };
  });

  const f = quote.freight;
  if (f.kind === 'unknown') {
    throw new DomainError('FREIGHT_UNKNOWN', `Freight for quote ${quote.quoteId} is not known yet`, { quoteId: quote.quoteId });
  }
  const freightPaise = f.kind === 'included' ? 0 : f.amountPaise;
  const principal = lines.reduce((a, b) => (b.taxablePaise > a.taxablePaise ? b : a));
  const freightGst = freightPaise > 0 ? computeGst(freightPaise, principal.rateBp, supplyType) : NO_GST;

  const goodsTaxable = lines.reduce((s, l) => s + l.taxablePaise, 0);
  const gst = lines.reduce((g, l) => addGst(g, l.gst), freightGst);
  const taxablePaise = goodsTaxable + freightPaise;

  return {
    quoteId: quote.quoteId,
    supplyType,
    lines,
    freightPaise,
    freightGst,
    freightIsEstimate: f.kind === 'estimated',
    taxablePaise,
    gst,
    totalPaise: taxablePaise + gst.total,
  };
}

/**
 * GST rate for one line, in order of trust:
 *   1. the rate the buyer confirmed for the item (old bill, or a cited source they accepted)
 *   2. a verified rate for the item's HSN code (tax.ts)
 *   3. the rate the dealer stated on this quote
 * Otherwise the quote cannot be costed. No rate is ever assumed.
 */
export function lineGstRate(rl: RequirementLine, ql: QuoteLine, quoteId: string): BasisPoints {
  if (rl.gstRateBp !== null) return rl.gstRateBp;
  if (rl.hsnCode) {
    for (let len = rl.hsnCode.length; len >= 4; len--) {
      const r = GST_RATES_BY_HSN[rl.hsnCode.slice(0, len)];
      if (r !== undefined) return r;
    }
  }
  if (ql.statedGstRateBp !== null) return ql.statedGstRateBp;
  throw new DomainError('GST_RATE_UNKNOWN', `GST rate for ${rl.itemName} is not known yet`, { quoteId, lineId: rl.lineId, hsnCode: rl.hsnCode });
}