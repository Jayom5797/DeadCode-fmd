import { DomainError } from './errors';
import { applyBasisPoints, BasisPoints, Paise } from './money';

/**
 * GST rates by HSN prefix, in basis points.
 * Only entries that have been checked are listed; anything else throws UNKNOWN_HSN.
 *
 * 8302 (base-metal mountings, fittings: hinges, handles, door fittings): 18%.
 * Source: CBIC notification 1/2017-Central Tax (Rate), Schedule III.
 * UNVERIFIED against the current CBIC rate finder (https://cbic-gst.gov.in/gst-goods-services-rates.html)
 * after the 2025 rate rationalisation. Verify before production use.
 */
export const GST_RATES_BY_HSN: Readonly<Record<string, BasisPoints>> = {
  8302: 1800,
};

/** Longest matching HSN prefix wins. */
export function gstRateFor(hsnCode: string): BasisPoints {
  for (let len = hsnCode.length; len >= 4; len--) {
    const rate = GST_RATES_BY_HSN[hsnCode.slice(0, len)];
    if (rate !== undefined) return rate;
  }
  throw new DomainError('UNKNOWN_HSN', `No verified GST rate for HSN ${hsnCode}`, { hsnCode });
}

export type SupplyType = 'intraState' | 'interState';

/** IGST Act s.7 (inter-state) vs s.8 (intra-state): compares supplier state with place of supply. */
export function supplyTypeFor(supplierState: string, placeOfSupplyState: string): SupplyType {
  return supplierState === placeOfSupplyState ? 'intraState' : 'interState';
}

export interface GstBreakup {
  readonly cgst: Paise;
  readonly sgst: Paise;
  readonly igst: Paise;
  readonly total: Paise;
}

export const NO_GST: GstBreakup = { cgst: 0, sgst: 0, igst: 0, total: 0 };

/** Intra-state splits the rate equally into CGST and SGST; inter-state charges IGST. */
export function computeGst(taxable: Paise, rate: BasisPoints, type: SupplyType): GstBreakup {
  if (type === 'interState') {
    const igst = applyBasisPoints(taxable, rate);
    return { cgst: 0, sgst: 0, igst, total: igst };
  }
  if (rate % 2 !== 0) throw new DomainError('UNSUPPORTED_RATE', 'Intra-state rate must split evenly into CGST and SGST', { rate });
  const half = applyBasisPoints(taxable, rate / 2);
  return { cgst: half, sgst: half, igst: 0, total: half * 2 };
}

export function addGst(a: GstBreakup, b: GstBreakup): GstBreakup {
  return { cgst: a.cgst + b.cgst, sgst: a.sgst + b.sgst, igst: a.igst + b.igst, total: a.total + b.total };
}
