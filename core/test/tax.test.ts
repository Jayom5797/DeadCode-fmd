import { computeGst, DomainError, gstRateFor, supplyTypeFor } from '../src';

describe('GST', () => {
  test('known HSN by longest prefix', () => {
    expect(gstRateFor('8302')).toBe(1800);
    expect(gstRateFor('83024110')).toBe(1800);
  });

  test('unknown HSN is an error, never a default rate', () => {
    expect(() => gstRateFor('7216')).toThrow(DomainError);
    try { gstRateFor('7216'); } catch (e) { expect((e as DomainError).code).toBe('UNKNOWN_HSN'); }
  });

  test('supply type from states', () => {
    expect(supplyTypeFor('27', '27')).toBe('intraState');
    expect(supplyTypeFor('24', '27')).toBe('interState');
  });

  test('intra-state splits into CGST and SGST', () => {
    expect(computeGst(3_380_000, 1800, 'intraState')).toEqual({ cgst: 304_200, sgst: 304_200, igst: 0, total: 608_400 });
  });

  test('inter-state is IGST', () => {
    expect(computeGst(3_000_000, 1800, 'interState')).toEqual({ cgst: 0, sgst: 0, igst: 540_000, total: 540_000 });
  });

  test('odd intra-state rate cannot be split', () => {
    expect(() => computeGst(100, 1801, 'intraState')).toThrow(DomainError);
  });
});
