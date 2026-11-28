import { CaseState, discrepancies, Observation, specAttributes } from '../session/caseState';

/** The single next thing the buyer (or system) must do before the requirement can be confirmed. */
export type NextStep =
  | { readonly kind: 'request' }
  | { readonly kind: 'research'; readonly lineId: string; readonly itemName: string }
  | { readonly kind: 'discrepancy'; readonly lineId: string; readonly key: string; readonly label: string; readonly candidates: readonly Observation[] }
  | { readonly kind: 'confirm'; readonly lineId: string; readonly key: string; readonly label: string; readonly value: string; readonly sourceIds: readonly string[] }
  | { readonly kind: 'ask'; readonly lineId: string; readonly key: string; readonly label: string; readonly whyItMatters: string | null; readonly options: readonly string[] }
  | { readonly kind: 'quantity'; readonly lineId: string; readonly itemName: string; readonly usageUnits: number | null; readonly usageText: string | null }
  | { readonly kind: 'unit'; readonly lineId: string; readonly itemName: string }
  | { readonly kind: 'hsn'; readonly lineId: string; readonly itemName: string; readonly suggestion: { readonly code: string | null; readonly gstRateBp: number | null; readonly sourceIds: readonly string[] } | null }
  | { readonly kind: 'ready' }
  | { readonly kind: 'none' };

/**
 * Deterministic question order: research gaps, then conflicts between sources, then values to
 * confirm, then missing values, then quantity/unit/HSN. One step at a time.
 */
export function nextStep(s: CaseState): NextStep {
  if (s.status !== 'capturing' && s.status !== 'clarifying') return { kind: 'none' };
  if (!s.request || !s.lineOrder.length) return { kind: 'request' };
  for (const lineId of s.lineOrder) {
    const l = s.lines[lineId];
    if (!l.researched && !Object.keys(l.confirmed).length) return { kind: 'research', lineId, itemName: l.item.itemName };
  }
  const d = discrepancies(s)[0];
  if (d) return { kind: 'discrepancy', lineId: d.lineId, key: d.key, label: labelFor(s, d.lineId, d.key), candidates: d.candidates };
  for (const lineId of s.lineOrder) {
    const pending = specAttributes(s.lines[lineId]).find((a) => a.status === 'needsConfirmation');
    if (pending) return { kind: 'confirm', lineId, key: pending.key, label: pending.label, value: pending.value!, sourceIds: pending.sourceIds };
  }
  for (const lineId of s.lineOrder) {
    const l = s.lines[lineId];
    const missing = specAttributes(l).find((a) => a.status === 'missing');
    if (missing) {
      const c = l.checklist.find((x) => x.key === missing.key);
      return { kind: 'ask', lineId, key: missing.key, label: missing.label, whyItMatters: c?.whyItMatters ?? null, options: c?.options ?? [] };
    }
  }
  for (const lineId of s.lineOrder) {
    const l = s.lines[lineId];
    if (l.quantity === null) return { kind: 'quantity', lineId, itemName: l.item.itemName, usageUnits: l.item.usage?.unitsCount ?? null, usageText: l.item.usage?.text ?? null };
    if (l.unit === null) return { kind: 'unit', lineId, itemName: l.item.itemName };
    // HSN is optional: the buyer can enter it, look it up online, or skip so dealers state HSN and GST rate.
    if (l.hsnCode === null && !l.hsnSkipped) return { kind: 'hsn', lineId, itemName: l.item.itemName, suggestion: l.hsnSuggestion };
  }
  return { kind: 'ready' };
}

function labelFor(s: CaseState, lineId: string, key: string): string {
  const l = s.lines[lineId];
  return l.checklist.find((c) => c.key === key)?.label ?? l.confirmed[key]?.label ?? key;
}

/**
 * Buyer answers "per door" or "total". Per-unit answers are multiplied by the usage count the
 * buyer stated; the multiplication happens here, never in the model or the UI.
 */
export function quantityFromAnswer(answer: { readonly total?: number; readonly perUsageUnit?: number }, usageUnits: number | null): number {
  if (answer.total !== undefined && answer.perUsageUnit !== undefined) throw new Error('Give either total or perUsageUnit, not both');
  if (answer.total !== undefined) return answer.total;
  if (answer.perUsageUnit === undefined) throw new Error('No quantity given');
  if (usageUnits === null) throw new Error('Per-unit quantity needs a usage count; give the total instead');
  return answer.perUsageUnit * usageUnits;
}
