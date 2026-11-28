import { applyBasisPoints, assertPaise, DomainError, formatInr, removeBasisPoints, rupeesToPaise } from '../src';

describe('money', () => {
  test('rupees to paise accepts up to 2 decimals', () => {
    expect(rupeesToPaise(48)).toBe(4800);
    expect(rupeesToPaise(48.5)).toBe(4850);
    expect(rupeesToPaise(0.1 + 0.2)).toBe(30);
  });

  test('rejects sub-paisa precision, negatives and non-finite values', () => {
    expect(() => rupeesToPaise(1.005)).toThrow(DomainError);
    expect(() => rupeesToPaise(-1)).toThrow(/non-negative/);
    expect(() => rupeesToPaise(Number.NaN)).toThrow(DomainError);
    expect(() => assertPaise(1.5)).toThrow(DomainError);
  });

  test('basis points round half-up', () => {
    expect(applyBasisPoints(3_380_000, 1800)).toBe(608_400);
    expect(applyBasisPoints(5, 1000)).toBe(1); // 0.5 -> 1
    expect(applyBasisPoints(4, 1000)).toBe(0); // 0.4 -> 0
    expect(() => applyBasisPoints(100, -1)).toThrow(DomainError);
    expect(() => applyBasisPoints(100, 1.5)).toThrow(DomainError);
  });

  test('large amounts keep precision', () => {
    expect(applyBasisPoints(900_000_000_000_000, 1800)).toBe(162_000_000_000_000);
  });

  test('removes tax from inclusive prices', () => {
    expect(removeBasisPoints(11_800, 1800)).toBe(10_000);
    expect(removeBasisPoints(5_664, 1800)).toBe(4_800);
  });

  test('formats INR with Indian grouping', () => {
    expect(formatInr(3_540_000)).toBe('₹35,400.00');
    expect(formatInr(1_00_00_000_00)).toBe('₹1,00,00,000.00'); // 1 crore
  });
});
