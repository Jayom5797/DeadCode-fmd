import { PaymentTerms, Quote, SpecAttribute } from '../src';
import { quote } from './fixtures';

describe('schemas', () => {
  test('missing specs have no value; present values need a source', () => {
    expect(SpecAttribute.safeParse({ key: 'size', label: 'Size', value: null, status: 'missing', sourceIds: [] }).success).toBe(true);
    expect(SpecAttribute.safeParse({ key: 'size', label: 'Size', value: '100 mm', status: 'missing', sourceIds: ['S1'] }).success).toBe(false);
    expect(SpecAttribute.safeParse({ key: 'size', label: 'Size', value: null, status: 'confirmed', sourceIds: ['S1'] }).success).toBe(false);
    expect(SpecAttribute.safeParse({ key: 'size', label: 'Size', value: '100 mm', status: 'needsConfirmation', sourceIds: [] }).success).toBe(false);
  });

  test('payment terms are internally consistent', () => {
    expect(PaymentTerms.safeParse({ advancePercent: 100, balanceDue: 'notApplicable' }).success).toBe(true);
    expect(PaymentTerms.safeParse({ advancePercent: 0, balanceDue: 'netDays', netDays: 30 }).success).toBe(true);
    expect(PaymentTerms.safeParse({ advancePercent: 0, balanceDue: 'netDays' }).success).toBe(false);
    expect(PaymentTerms.safeParse({ advancePercent: 100, balanceDue: 'onDelivery' }).success).toBe(false);
    expect(PaymentTerms.safeParse({ advancePercent: 50, balanceDue: 'notApplicable' }).success).toBe(false);
  });

  test('quotes reject float money and bad state codes', () => {
    const q = quote('B');
    expect(Quote.safeParse({ ...q, freight: { kind: 'charged', amountPaise: 34.5 } }).success).toBe(false);
    expect(Quote.safeParse({ ...q, dealer: { ...q.dealer, stateCode: 'GJ' } }).success).toBe(false);
    expect(Quote.safeParse({ ...q, evidenceIds: [] }).success).toBe(false);
  });
});
