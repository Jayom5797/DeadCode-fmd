import { compareLineSpecs, DomainError, evaluateQuotes, normalizeSpecValue, Requirement } from '../src';
import { quote, requirement } from './fixtures';

describe('spec comparison', () => {
  test('normalisation is purely mechanical', () => {
    expect(normalizeSpecValue('  100   MM ')).toBe('100mm');
    expect(normalizeSpecValue('SS 304')).toBe('ss 304');
    expect(normalizeSpecValue('ＳＳ３０４')).toBe('ss304');
  });

  test('match, mismatch and unstated', () => {
    const r = compareLineSpecs(requirement.lines[0], { type: 'Butt hinge, ball bearing', size: '90 mm' });
    expect(r.results.map((x) => x.result)).toEqual(['match', 'mismatch', 'unstated']);
    expect([r.matched, r.mismatched, r.unstated]).toEqual([1, 1, 1]);
  });

  test('refuses to compare against unconfirmed buyer specs', () => {
    const line = { ...requirement.lines[0], specs: [{ key: 'size', label: 'Size', value: '100 mm', status: 'needsConfirmation' as const, sourceIds: ['U1'] }] };
    expect(() => compareLineSpecs(line, {})).toThrow(DomainError);
  });
});

describe('evaluateQuotes', () => {
  const rec = evaluateQuotes(requirement, [quote('A'), quote('B'), quote('C')]);
  const byId = (id: string) => rec.evaluations.find((e) => e.quoteId === id)!;

  test('cheapest non-conforming quote is excluded; best conforming is recommended', () => {
    expect(rec.cheapestQuoteId).toBe('C');
    expect(rec.recommendedQuoteId).toBe('B');
    expect(rec.excluded).toEqual([{ quoteId: 'C', reasons: ['nonConforming'] }]);
  });

  test('conformance per quote', () => {
    expect(byId('A').conformance).toBe('needsConfirmation');
    expect(byId('B').conformance).toBe('conforming');
    expect(byId('C').conformance).toBe('nonConforming');
    expect(byId('B').specMatchPercent).toBe(100);
    expect(byId('A').specMatchPercent).toBe(80);
  });

  test('scores use explicit weights', () => {
    const b = byId('B').score!;
    expect(b.spec).toBe(30);
    expect(b.delivery).toBe(20);
    expect(b.cost).toBeCloseTo((50 * 3_386_600) / 3_540_000, 10);
  });

  test('late delivery loses points per day', () => {
    const r = evaluateQuotes(requirement, [quote('B', { deliveryDays: 10 })]);
    expect(r.evaluations[0].score!.delivery).toBe(14);
    const r2 = evaluateQuotes(requirement, [quote('B', { deliveryDays: 30 })]);
    expect(r2.evaluations[0].score!.delivery).toBe(0);
  });

  test('without a buyer deadline delivery is relative to the fastest', () => {
    const r = evaluateQuotes(Requirement.parse({ ...requirement, requiredWithinDays: null }), [quote('A'), quote('B')]);
    expect(r.evaluations.find((e) => e.quoteId === 'B')!.score!.delivery).toBe(12);
  });

  test('non-comparable quotes are reported, never recommended', () => {
    const r = evaluateQuotes(requirement, [quote('B', { freight: { kind: 'unknown' } }), quote('A')]);
    expect(r.recommendedQuoteId).toBe('A');
    expect(r.excluded).toEqual([{ quoteId: 'B', reasons: ['notComparable'] }]);
    expect(r.evaluations[0].notComparableReason?.code).toBe('FREIGHT_UNKNOWN');
  });

  test('no recommendation when nothing is eligible', () => {
    const r = evaluateQuotes(requirement, [quote('C')]);
    expect(r.recommendedQuoteId).toBeNull();
    expect(r.cheapestQuoteId).toBe('C');
  });

  test('no quotes is an error', () => {
    expect(() => evaluateQuotes(requirement, [])).toThrow(DomainError);
  });

  test('ties break on total then id', () => {
    const r = evaluateQuotes(requirement, [quote('B', { quoteId: 'B2' }), quote('B')]);
    expect(r.recommendedQuoteId).toBe('B');
  });
});
