import { DomainError, landedCost, Requirement } from '../src';
import { quote, requirement } from './fixtures';

describe('landedCost', () => {
  test.each([
    ['A', 3_988_400, 'intraState'],
    ['B', 3_540_000, 'interState'],
    ['C', 3_386_600, 'interState'],
  ] as const)('reproduces prototype total for %s', (id, total, supply) => {
    const c = landedCost(requirement, quote(id));
    expect(c.totalPaise).toBe(total);
    expect(c.supplyType).toBe(supply);
  });

  test('intra-state quote has CGST and SGST, no IGST', () => {
    const c = landedCost(requirement, quote('A'));
    expect(c.gst).toEqual({ cgst: 304_200, sgst: 304_200, igst: 0, total: 608_400 });
  });

  test('freight taxed at principal supply rate', () => {
    const c = landedCost(requirement, quote('B'));
    expect(c.freightPaise).toBe(340_000);
    expect(c.freightGst.igst).toBe(61_200);
  });

  test('included freight adds nothing', () => {
    const c = landedCost(requirement, quote('B', { freight: { kind: 'included' } }));
    expect(c.freightPaise).toBe(0);
    expect(c.freightGst.total).toBe(0);
    expect(c.totalPaise).toBe(2_660_000 + 478_800);
  });

  test('estimated freight is flagged', () => {
    const c = landedCost(requirement, quote('B', { freight: { kind: 'estimated', amountPaise: 300_000, basis: '520 km x Rs 5.77/km tempo' } }));
    expect(c.freightIsEstimate).toBe(true);
  });

  test('inclusive prices are converted to exclusive before tax', () => {
    const q = quote('B', {
      priceBasis: 'inclusiveOfGst',
      lines: [
        { lineId: 'hinge', unitPricePaise: 5_664, offeredSpecs: {} },
        { lineId: 'handle', unitPricePaise: 14_396, offeredSpecs: {} },
      ],
    });
    expect(landedCost(requirement, q).totalPaise).toBe(3_540_000);
  });

  test('unknown freight blocks costing', () => {
    expect(() => landedCost(requirement, quote('B', { freight: { kind: 'unknown' } }))).toThrow(/Freight/);
  });

  test('missing line blocks costing', () => {
    const q = quote('B', { lines: [{ lineId: 'hinge', unitPricePaise: 4800, offeredSpecs: {} }] });
    expect(() => landedCost(requirement, q)).toThrow(DomainError);
  });

  test('no known GST rate blocks costing; it is never assumed', () => {
    const r = Requirement.parse({ ...requirement, lines: [{ ...requirement.lines[0], hsnCode: '7216' }, requirement.lines[1]] });
    expect(() => landedCost(r, quote('B'))).toThrow(/GST rate for Butt hinge is not known/);
    const noHsn = Requirement.parse({ ...requirement, lines: [{ ...requirement.lines[0], hsnCode: null }, requirement.lines[1]] });
    expect(() => landedCost(noHsn, quote('B'))).toThrow(DomainError);
  });

  test('without HSN, the dealer-stated GST rate is used', () => {
    const noHsn = Requirement.parse({ ...requirement, lines: [{ ...requirement.lines[0], hsnCode: null }, requirement.lines[1]] });
    const q = quote('B');
    const stated = { ...q, lines: q.lines.map((l) => (l.lineId === 'hinge' ? { ...l, statedGstRateBp: 1200 } : l)) };
    const c = landedCost(noHsn, stated);
    expect(c.lines.find((l) => l.lineId === 'hinge')!.rateBp).toBe(1200);
    expect(c.lines.find((l) => l.lineId === 'hinge')!.gst.igst).toBe(1_440_000 * 12 / 100);
  });

  test('a buyer-confirmed rate overrides the HSN table', () => {
    const r = Requirement.parse({ ...requirement, lines: [{ ...requirement.lines[0], gstRateBp: 500 }, requirement.lines[1]] });
    expect(landedCost(r, quote('B')).lines[0].rateBp).toBe(500);
  });
});
