import { DomainError } from './errors';
import { LandedCost, landedCost } from './landedCost';
import { Quote, Requirement } from './schemas';
import { compareLineSpecs, LineSpecComparison } from './specMatch';

/** Score weights out of 100. Explicit product decision: cost first, then spec fit, then speed. */
export const SCORE_WEIGHTS = { cost: 50, spec: 30, delivery: 20 } as const;
/** Points lost per day beyond the buyer's deadline. 10 late days = 0 delivery points. */
export const DELIVERY_PENALTY_PER_LATE_DAY = 2;

export type Conformance = 'conforming' | 'needsConfirmation' | 'nonConforming';

export interface OfferEvaluation {
  readonly quoteId: string;
  readonly comparable: boolean;
  /** Present when not comparable: the domain error code and message. */
  readonly notComparableReason?: { readonly code: string; readonly message: string };
  readonly cost?: LandedCost;
  readonly specs: readonly LineSpecComparison[];
  readonly conformance: Conformance;
  readonly specMatchPercent: number;
  readonly score?: { readonly cost: number; readonly spec: number; readonly delivery: number; readonly total: number };
}

export type ExclusionReason = 'notComparable' | 'nonConforming';

export interface Recommendation {
  readonly recommendedQuoteId: string | null;
  readonly cheapestQuoteId: string | null;
  readonly excluded: readonly { readonly quoteId: string; readonly reasons: readonly ExclusionReason[] }[];
  readonly evaluations: readonly OfferEvaluation[];
}

function specsFor(req: Requirement, quote: Quote): LineSpecComparison[] {
  return req.lines.map((l) => compareLineSpecs(l, quote.lines.find((q) => q.lineId === l.lineId)?.offeredSpecs ?? {}));
}

function conformanceOf(specs: readonly LineSpecComparison[]): Conformance {
  if (specs.some((s) => s.mismatched > 0)) return 'nonConforming';
  if (specs.some((s) => s.unstated > 0)) return 'needsConfirmation';
  return 'conforming';
}

function deliveryPoints(days: number, req: Requirement, fastest: number): number {
  if (req.requiredWithinDays === null) return (SCORE_WEIGHTS.delivery * fastest) / days;
  return Math.max(0, SCORE_WEIGHTS.delivery - DELIVERY_PENALTY_PER_LATE_DAY * Math.max(0, days - req.requiredWithinDays));
}

/**
 * Evaluates every quote and recommends one.
 * Non-conforming (any spec mismatch) and non-comparable (unknown freight, missing line, unknown HSN)
 * quotes are never recommended, even when cheapest. Ties break on lower total, then quoteId.
 */
export function evaluateQuotes(req: Requirement, quotes: readonly Quote[]): Recommendation {
  if (!quotes.length) throw new DomainError('NO_QUOTES', 'No quotes to evaluate');

  type Base = Omit<OfferEvaluation, 'score'> & { readonly quote: Quote };
  const base = quotes.map((q): Base => {
    const specs = specsFor(req, q);
    const matched = specs.reduce((s, l) => s + l.matched, 0);
    const total = specs.reduce((s, l) => s + l.results.length, 0);
    const shared = { quoteId: q.quoteId, specs, conformance: conformanceOf(specs), specMatchPercent: Math.round((100 * matched) / total), quote: q };
    try {
      return { ...shared, comparable: true, cost: landedCost(req, q) };
    } catch (e) {
      if (!(e instanceof DomainError)) throw e;
      return { ...shared, comparable: false, notComparableReason: { code: e.code, message: e.message } };
    }
  });

  const priced = base.filter((b) => b.cost);
  const minTotal = Math.min(...priced.map((b) => b.cost!.totalPaise));
  const fastest = Math.min(...priced.map((b) => b.quote.deliveryDays));

  const evaluations: OfferEvaluation[] = base.map(({ quote, ...b }) => {
    if (!b.cost) return b;
    const cost = (SCORE_WEIGHTS.cost * minTotal) / b.cost.totalPaise;
    const spec = (SCORE_WEIGHTS.spec * b.specMatchPercent) / 100;
    const delivery = deliveryPoints(quote.deliveryDays, req, fastest);
    return { ...b, score: { cost, spec, delivery, total: cost + spec + delivery } };
  });

  const excluded = evaluations
    .map((e) => ({ quoteId: e.quoteId, reasons: [...(e.comparable ? [] : ['notComparable' as const]), ...(e.conformance === 'nonConforming' ? ['nonConforming' as const] : [])] }))
    .filter((x) => x.reasons.length);

  const eligible = evaluations.filter((e) => e.score && e.conformance !== 'nonConforming');
  const best = [...eligible].sort((a, b) =>
    b.score!.total - a.score!.total || a.cost!.totalPaise - b.cost!.totalPaise || a.quoteId.localeCompare(b.quoteId))[0];
  const cheapest = evaluations.filter((e) => e.cost)
    .sort((a, b) => a.cost!.totalPaise - b.cost!.totalPaise || a.quoteId.localeCompare(b.quoteId))[0];

  return { recommendedQuoteId: best?.quoteId ?? null, cheapestQuoteId: cheapest?.quoteId ?? null, excluded, evaluations };
}
