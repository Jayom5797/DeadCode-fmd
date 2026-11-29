import { Requirement } from '@findmydeal/core';
import { agreementHash, describePayment } from '../src/planning/agreement';
import { estimateFreight } from '../src/planning/freight';
import { nextNegotiationAction } from '../src/planning/negotiation';
import { checkOtp, generateOtp, generateToken, OTP_MAX_FAILED_ATTEMPTS, otpHash, tokenHash } from '../src/planning/otp';
import { advanceAmount, upiPaymentLink } from '../src/planning/upi';
import { quantityFromAnswer } from '../src/validation/clarification';
import { assembleQuote, claimsFromCall } from '../src/validation/quoteAssembly';
import { deliveryLocationOf } from '../src/planning/callScript';

const m = { targetPaise: 4500, walkAwayPaise: 5200 };

describe('negotiation policy', () => {
  test('accepts at or below target', () => expect(nextNegotiationAction(4500, m, 0)).toEqual({ kind: 'accept', pricePaise: 4500 }));
  test('round 1 counters at target', () => expect(nextNegotiationAction(5800, m, 0)).toEqual({ kind: 'counter', pricePaise: 4500, round: 1 }));
  test('round 2 counters at midpoint, whole rupees, capped at walk-away', () => {
    expect(nextNegotiationAction(5000, m, 1)).toEqual({ kind: 'counter', pricePaise: 4700, round: 2 });
    expect(nextNegotiationAction(6500, m, 1)).toEqual({ kind: 'counter', pricePaise: 5200, round: 2 });
  });
  test('after rounds, accept within walk-away or walk away', () => {
    expect(nextNegotiationAction(5100, m, 2)).toEqual({ kind: 'accept', pricePaise: 5100 });
    expect(nextNegotiationAction(5300, m, 2)).toEqual({ kind: 'walkAway', reason: 'roundsExhausted' });
  });
  test('midpoint rounding below target falls back to target', () => {
    expect(nextNegotiationAction(4600, { targetPaise: 4550, walkAwayPaise: 5000 }, 1)).toEqual({ kind: 'counter', pricePaise: 4550, round: 2 });
  });
});

describe('freight estimate', () => {
  test('rounds distance up to whole km and labels the estimate', () => {
    expect(estimateFreight(150_400, 600)).toEqual({ kind: 'estimated', amountPaise: 151 * 600, basis: '151 km road distance x buyer rate 6.00 rupees/km' });
  });
  test('rejects non-positive distance', () => expect(() => estimateFreight(0, 600)).toThrow());
});

describe('OTP and tokens', () => {
  test('OTP is 6 digits', () => { for (let i = 0; i < 50; i++) expect(generateOtp()).toMatch(/^\d{6}$/); });
  test('checks expiry, lockout, mismatch and binding to agreement', async () => {
    const hash = await otpHash('123456', 'agr1');
    const issued = { hash, expiresAt: '2025-01-10T08:10:00Z', failedAttempts: 0 };
    expect(await checkOtp('123456', 'agr1', issued, '2025-01-10T08:05:00Z')).toBe('ok');
    expect(await checkOtp('123456', 'agr2', issued, '2025-01-10T08:05:00Z')).toBe('mismatch');
    expect(await checkOtp('12345', 'agr1', issued, '2025-01-10T08:05:00Z')).toBe('mismatch');
    expect(await checkOtp('123456', 'agr1', issued, '2025-01-10T08:11:00Z')).toBe('expired');
    expect(await checkOtp('123456', 'agr1', { ...issued, failedAttempts: OTP_MAX_FAILED_ATTEMPTS }, '2025-01-10T08:05:00Z')).toBe('locked');
    expect(await checkOtp('123456', 'agr1', null, '2025-01-10T08:05:00Z')).toBe('notIssued');
  });
  test('tokens are URL-safe and hashed', async () => {
    const t = generateToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await tokenHash(t)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('UPI', () => {
  test('builds an NPCI intent link', () => {
    expect(upiPaymentLink({ payeeUpiId: 'shop@okhdfc', payeeName: 'Shop & Co', amountPaise: 1_770_050, note: 'Advance', reference: 'agr1' }))
      .toBe('upi://pay?pa=shop%40okhdfc&pn=Shop%20%26%20Co&am=17700.50&cu=INR&tn=Advance&tr=agr1');
  });
  test('rejects bad UPI IDs and amounts', () => {
    expect(() => upiPaymentLink({ payeeUpiId: 'not-a-vpa', payeeName: 'x', amountPaise: 100, note: '', reference: 'r' })).toThrow();
    expect(() => upiPaymentLink({ payeeUpiId: 'a@ok', payeeName: 'x', amountPaise: 0, note: '', reference: 'r' })).toThrow();
  });
  test('advance rounds half-up', () => {
    expect(advanceAmount(3_540_000, 50)).toBe(1_770_000);
    expect(advanceAmount(3_988_401, 30)).toBe(1_196_520);
  });
});

describe('agreement helpers', () => {
  test('payment wording', () => {
    expect(describePayment({ advancePercent: 100, balanceDue: 'notApplicable' })).toBe('100% advance');
    expect(describePayment({ advancePercent: 0, balanceDue: 'netDays', netDays: 30 })).toBe('0% advance, balance within 30 days of delivery');
  });
  test('hash is deterministic', async () => expect(await agreementHash('x')).toBe(await agreementHash('x')));
});

describe('quantity answers', () => {
  test('total or per-unit times usage count', () => {
    expect(quantityFromAnswer({ total: 300 }, null)).toBe(300);
    expect(quantityFromAnswer({ perUsageUnit: 3 }, 100)).toBe(300);
  });
  test('rejects ambiguous or impossible answers', () => {
    expect(() => quantityFromAnswer({ total: 1, perUsageUnit: 1 }, 100)).toThrow();
    expect(() => quantityFromAnswer({}, 100)).toThrow();
    expect(() => quantityFromAnswer({ perUsageUnit: 3 }, null)).toThrow();
  });
});

describe('quote assembly: price unit', () => {
  const requirement = Requirement.parse({
    requirementId: 'r1', buyer: { businessName: 'Utsav', stateCode: '27' }, requiredWithinDays: null,
    lines: [{ lineId: 'L1', itemName: 'ethernet wire', hsnCode: '8544', gstRateBp: 1800, quantity: 100, unit: 'pcs', specs: [{ key: 'category', label: 'Category', value: 'Cat6a', status: 'confirmed', sourceIds: ['e1'] }] }],
  });
  const dealer = { dealerId: 'd1', name: 'Utsav', city: 'Mumbai', stateCode: '27', phoneE164: '+919800000001', address: null, source: 'buyer' as const, sourceRef: null, location: null };
  const x = (priceUnit: { value: 'pcs' | 'm'; quote: string } | null) => ({
    isQuote: true,
    lines: [{ lineId: 'L1', unitPriceRupees: 11, priceQuote: '11 rupees per meter', offeredSpecs: [], gstRatePercent: null, priceUnit }],
    priceBasis: { value: 'exclusiveOfGst' as const, quote: 'GST separate' }, freight: null,
    deliveryDays: { value: 3, quote: '3 din' }, payment: { advancePercent: 0, balanceDue: 'onDelivery' as const, netDays: null, quote: 'on delivery' },
    upiId: null, gstin: null, dispatchFrom: null,
  });
  const ctx = { requirement, dealer, quoteId: 'q1', source: 'callTranscript' as const, evidenceIds: ['e9'] };
  test('a price per metre for an order in pieces is not used, and the dealer is asked per piece', () => {
    const a = assembleQuote(x({ value: 'm', quote: 'per meter' }), ctx);
    expect(a.quote).toBeNull();
    expect(a.missing).toContain('price per piece for ethernet wire (you quoted ₹11 per metre)');
    expect(claimsFromCall(x({ value: 'm', quote: 'per meter' }), requirement, 'd1', 'e9', '2026-01-01T00:00:00Z', () => 'c1').map((c) => c.field)).toEqual(['deliveryDays', 'payment']);
  });
  test('a price in the ordered unit, or with no unit stated, is used', () => {
    expect(assembleQuote(x({ value: 'pcs', quote: 'per piece' }), ctx).quote?.lines[0].unitPricePaise).toBe(1100);
    expect(assembleQuote(x(null), ctx).quote?.lines[0].unitPricePaise).toBe(1100);
  });
});

describe('call brief', () => {
  test('delivery location is the typed area and city, else the city', () => {
    expect(deliveryLocationOf({ city: 'Vasai', address: 'Navghar, Vasai East' })).toBe('Navghar, Vasai East, Vasai');
    expect(deliveryLocationOf({ city: 'Vasai', address: null })).toBe('Vasai');
  });
});
