import { DomainError } from './errors';
import { BasisPoints, Paise, removeBasisPoints } from './money';
import { Quote, Requirement } from './schemas';
import { addGst, computeGst, GstBreakup, gstRateFor, NO_GST, SupplyType, supplyTypeFor } from './tax';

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
    const rateBp = gstRateFor(rl.hsnCode);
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
