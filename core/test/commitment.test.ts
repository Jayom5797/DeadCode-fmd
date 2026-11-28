import { checkClaims, Claim, finalizeBlockers } from '../src';
import { callClaimB, quote } from './fixtures';

const src = { kind: 'call' as const, evidenceId: 'B-CALL', at: '2025-01-10T08:35:00Z' };

describe('commitment check', () => {
  test('call says 3 days, quote says 5: conflict', () => {
    expect(checkClaims(quote('B'), [callClaimB])).toEqual([
      { claimId: 'B-c1', field: 'deliveryDays', status: 'conflict', claimed: 3, quoted: 5 },
    ]);
  });

  test('consistent claims across all fields', () => {
    const claims: Claim[] = [
      { claimId: 'c1', quoteId: 'B', field: 'unitPrice', lineId: 'hinge', valuePaise: 4800, source: src },
      { claimId: 'c2', quoteId: 'B', field: 'freight', freight: { kind: 'charged', amountPaise: 340_000 }, source: src },
      { claimId: 'c3', quoteId: 'B', field: 'payment', payment: { advancePercent: 50, balanceDue: 'beforeDispatch' }, source: src },
      { claimId: 'c4', quoteId: 'B', field: 'deliveryDays', days: 5, source: src },
    ];
    expect(checkClaims(quote('B'), claims).every((c) => c.status === 'consistent')).toBe(true);
  });

  test('conflicts on price, free freight and payment', () => {
    const claims: Claim[] = [
      { claimId: 'p', quoteId: 'B', field: 'unitPrice', lineId: 'hinge', valuePaise: 4700, source: src },
      { claimId: 'f', quoteId: 'B', field: 'freight', freight: { kind: 'included' }, source: src },
      { claimId: 'm', quoteId: 'B', field: 'payment', payment: { advancePercent: 30, balanceDue: 'onDelivery' }, source: src },
      { claimId: 'x', quoteId: 'B', field: 'unitPrice', lineId: 'nope', valuePaise: 1, source: src },
    ];
    expect(checkClaims(quote('B'), claims).map((c) => c.status)).toEqual(['conflict', 'conflict', 'conflict', 'conflict']);
  });

  test('claims for other quotes are ignored', () => {
    expect(checkClaims(quote('A'), [callClaimB])).toEqual([]);
  });

  test('unresolved conflict blocks finalising until the buyer resolves it', () => {
    expect(finalizeBlockers(quote('B'), [callClaimB], new Set())).toEqual([{ kind: 'unresolvedConflict', claimId: 'B-c1', field: 'deliveryDays' }]);
    expect(finalizeBlockers(quote('B'), [callClaimB], new Set(['B-c1']))).toEqual([]);
  });

  test('verbal-only quote and unknown freight block finalising', () => {
    const q = quote('B', { confirmation: 'unconfirmed', source: 'callTranscript', freight: { kind: 'unknown' } });
    expect(finalizeBlockers(q, [], new Set())).toEqual([{ kind: 'notConfirmedInWriting' }, { kind: 'freightUnknown' }]);
  });
});
