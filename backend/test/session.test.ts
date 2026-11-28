import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DeleteObjectsCommand, ListObjectVersionsCommand } from '@aws-sdk/client-s3';
import { BatchWriteCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { appendEntry, LedgerEntry } from '@findmydeal/core';
import { DynamoCaseRepository, MemoryCaseRepository, S3EvidenceStore } from '../src/adapters/storage';
import { applyEvent, reduce } from '../src/session/caseState';
import { Actor, BuyerProfile } from '../src/session/events';

const at = '2025-01-10T08:00:00.000Z';
const buyer: Actor = { kind: 'buyer', userId: 'u1' };
const other: Actor = { kind: 'buyer', userId: 'u2' };
const system: Actor = { kind: 'system', component: 't' };
const profile: BuyerProfile = { businessName: 'B', stateCode: '27', city: 'Pune', location: null };
const ev = (id: string) => ({ type: 'evidence.added' as const, evidence: { evidenceId: id, kind: 'transcript' as const, title: 't', at } });

describe('case reducer guards', () => {
  const opened = applyEvent(null, 'c1', at, buyer, { type: 'case.opened', ownerId: 'u1', buyer: profile });

  test('first event must be case.opened by its owner', () => {
    expect(() => applyEvent(null, 'c1', at, buyer, ev('e1'))).toThrow(/must start/);
    expect(() => applyEvent(null, 'c1', at, other, { type: 'case.opened', ownerId: 'u1', buyer: profile })).toThrow(/Only the buyer/);
    expect(() => applyEvent(opened, 'c1', at, buyer, { type: 'case.opened', ownerId: 'u1', buyer: profile })).toThrow(/already opened/);
  });

  test('buyer-only actions reject other actors', () => {
    let s = applyEvent(opened, 'c1', at, buyer, ev('e1'));
    expect(() => applyEvent(s, 'c1', at, other, { type: 'request.captured', transcript: 'x', language: 'en', evidenceId: 'e1' })).toThrow(/Only the buyer/);
    expect(() => applyEvent(s, 'c1', at, system, { type: 'case.cancelled', reason: 'x' })).toThrow(/Only the buyer/);
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'request.captured', transcript: 'x', language: 'en', evidenceId: 'nope' })).toThrow(/Unknown evidence/);
    expect(() => applyEvent(s, 'c1', at, buyer, ev('e1'))).toThrow(/Duplicate evidence/);
    s = applyEvent(s, 'c1', at, buyer, { type: 'case.cancelled', reason: 'changed mind' });
    expect(s.status).toBe('cancelled');
    expect(() => applyEvent(s, 'c1', at, buyer, ev('e2'))).toThrow(/cancelled/);
  });

  test('out-of-order steps are rejected with the current status', () => {
    const s = applyEvent(opened, 'c1', at, buyer, ev('e1'));
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'items.extracted', items: [], evidenceIds: ['e1'] } as never)).toThrow();
    expect(() => applyEvent(s, 'c1', at, system, { type: 'items.extracted', items: [{ lineId: 'L1', itemName: 'x', searchQuery: 'x', quote: 'x', quantity: null, usage: null }], evidenceIds: ['e1'] })).toThrow(/No request/);
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'dealer.removed', dealerId: 'd' })).toThrow(/while the case is capturing/);
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'offer.selected', quoteId: 'q' })).toThrow(/while the case is capturing/);
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'agreement.otpfailed' })).toThrow(/No OTP/);
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'payment.linkcreated', upiLink: 'upi://pay?x', amountPaise: 1, payeeUpiId: 'a@b' })).toThrow(/after the dealer accepts/);
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'checklist.researched', lineId: 'L1', specs: [{ key: 'a', label: 'A', whyItMatters: 'x', options: [], sourceIds: ['e1'] }], hsn: null })).toThrow(/while the case is capturing/);
  });

  test('items need unique line ids; specs need labels when new', () => {
    let s = applyEvent(opened, 'c1', at, buyer, ev('e1'));
    s = applyEvent(s, 'c1', at, buyer, { type: 'request.captured', transcript: 'x', language: 'en', evidenceId: 'e1' });
    const item = { lineId: 'L1', itemName: 'x', searchQuery: 'x', quote: 'x', quantity: null, usage: null };
    expect(() => applyEvent(s, 'c1', at, system, { type: 'items.extracted', items: [item, item], evidenceIds: ['e1'] })).toThrow(/Duplicate line/);
    s = applyEvent(s, 'c1', at, system, { type: 'items.extracted', items: [item], evidenceIds: ['e1'] });
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'spec.confirmed', lineId: 'L1', key: 'colour', value: 'red', sourceId: 'e1' })).toThrow(/needs a label/);
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'spec.confirmed', lineId: 'L9', key: 'colour', value: 'red', sourceId: 'e1' })).toThrow(/Unknown item/);
    const dup = [{ key: 'a', label: 'A', whyItMatters: 'x', options: [], sourceIds: ['e1'] }, { key: 'a', label: 'A', whyItMatters: 'x', options: [], sourceIds: ['e1'] }];
    expect(() => applyEvent(s, 'c1', at, system, { type: 'checklist.researched', lineId: 'L1', specs: dup, hsn: null })).toThrow(/Duplicate spec/);
    s = applyEvent(s, 'c1', at, buyer, { type: 'spec.confirmed', lineId: 'L1', key: 'colour', label: 'Colour', value: 'red', sourceId: 'e1' });
    expect(() => applyEvent(s, 'c1', at, buyer, { type: 'requirement.confirmed', requiredWithinDays: null })).toThrow(/not complete/);
  });

  test('closed cases accept only payment links and evidence', () => {
    const closed = { ...opened, status: 'closed' as const };
    expect(reduce(closed, 'c1', at, system, { type: 'llm.used', purpose: 'x', inputTokens: 1, outputTokens: 1 })).toBe(closed);
    expect(reduce(closed, 'c1', at, system, ev('e9')).evidence.e9).toBeDefined();
    expect(() => reduce(closed, 'c1', at, buyer, { type: 'case.cancelled', reason: 'x' })).toThrow(/closed/);
    expect(() => reduce({ ...closed }, 'c1', at, other, { type: 'payment.linkcreated', upiLink: 'upi://pay?x', amountPaise: 1, payeeUpiId: 'a@b' })).toThrow(/Only the buyer/);
  });
});

describe('repositories', () => {
  async function entries(n: number): Promise<LedgerEntry[]> {
    let c: LedgerEntry[] = [];
    for (let i = 0; i < n; i++) c = await appendEntry(c, { at, type: 'evidence.added', payload: { i }, evidenceIds: [] });
    return c;
  }

  test('memory repo rejects seq gaps', async () => {
    const r = new MemoryCaseRepository();
    const c = await entries(2);
    await r.appendEntries('c', 'o', [c[0]]);
    await expect(r.appendEntries('c', 'o', [c[0]])).rejects.toMatchObject({ code: 'CONFLICT' });
    await r.putIndex('dealerPhone', '+91', 'c', 'd1');
    await r.putIndex('dealerPhone', '+91', 'c', 'd2');
    expect(await r.findIndex('dealerPhone', '+91')).toEqual([{ caseId: 'c', ref: 'd2' }]);
  });

  test('dynamo repo writes conditional puts and maps conflicts', async () => {
    const send = jest.fn().mockResolvedValue({});
    const repo = new DynamoCaseRepository({ send } as never, 'tbl');
    const c = await entries(2);
    await repo.appendEntries('c1', 'u1', c);
    const tx = send.mock.calls[0][0] as TransactWriteCommand;
    expect(tx.input.TransactItems).toHaveLength(3);
    expect(tx.input.TransactItems![0].Put).toMatchObject({ Item: { pk: 'CASE#c1', sk: 'EVT#00000000' }, ConditionExpression: 'attribute_not_exists(pk)' });
    expect(tx.input.TransactItems![2].Put!.Item).toMatchObject({ pk: 'OWNER#u1', sk: 'CASE#c1' });
    await repo.appendEntries('c1', 'u1', []);
    expect(send).toHaveBeenCalledTimes(1);

    send.mockRejectedValueOnce(new TransactionCanceledException({ message: 'x', $metadata: {} }));
    await expect(repo.appendEntries('c1', 'u1', [c[1]])).rejects.toMatchObject({ code: 'CONFLICT' });
    send.mockRejectedValueOnce(new Error('boom'));
    await expect(repo.appendEntries('c1', 'u1', [c[1]])).rejects.toThrow('boom');
    await expect(repo.appendEntries('c1', 'u1', await entries(100))).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  test('dynamo repo erases ledger, owner and lookup items, retrying unprocessed deletes', async () => {
    const send = jest.fn()
      .mockResolvedValueOnce({ Items: [{ pk: 'CASE#c1', sk: 'EVT#00000000' }, { pk: 'CASE#c1', sk: 'EVT#00000001' }] })
      .mockResolvedValueOnce({ UnprocessedItems: { tbl: [{ DeleteRequest: { Key: { pk: 'CASE#c1', sk: 'EVT#00000001' } } }] } })
      .mockResolvedValueOnce({});
    const repo = new DynamoCaseRepository({ send } as never, 'tbl');
    await repo.deleteCase('c1', 'u1', [{ kind: 'dealerPhone', key: '+91' }]);
    const batch = send.mock.calls[1][0] as BatchWriteCommand;
    expect(batch.input.RequestItems!.tbl.map((r) => r.DeleteRequest!.Key)).toEqual([
      { pk: 'OWNER#u1', sk: 'CASE#c1' }, { pk: 'IDX#dealerPhone#+91', sk: 'CASE#c1' }, { pk: 'CASE#c1', sk: 'EVT#00000000' }, { pk: 'CASE#c1', sk: 'EVT#00000001' },
    ]);
    expect(send).toHaveBeenCalledTimes(3);

    const stuck = jest.fn().mockResolvedValueOnce({ Items: [] }).mockResolvedValue({ UnprocessedItems: { tbl: [{ DeleteRequest: { Key: {} } }] } });
    await expect(new DynamoCaseRepository({ send: stuck } as never, 'tbl').deleteCase('c1', 'u1', [])).rejects.toMatchObject({ code: 'EXTERNAL_API' });
  });

  test('S3 evidence erase deletes every version with governance bypass', async () => {
    const send = jest.fn()
      .mockResolvedValueOnce({ Versions: [{ Key: 'cases/c1/e1', VersionId: 'v1' }], DeleteMarkers: [{ Key: 'cases/c1/e2', VersionId: 'v2' }], NextKeyMarker: 'k' })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Versions: [] });
    expect(await new S3EvidenceStore({ send } as never, 'b').deleteCase('c1')).toBe(2);
    expect((send.mock.calls[0][0] as ListObjectVersionsCommand).input.Prefix).toBe('cases/c1/');
    expect((send.mock.calls[1][0] as DeleteObjectsCommand).input).toMatchObject({ BypassGovernanceRetention: true, Delete: { Objects: [{ Key: 'cases/c1/e1', VersionId: 'v1' }, { Key: 'cases/c1/e2', VersionId: 'v2' }] } });
    const failing = jest.fn().mockResolvedValueOnce({ Versions: [{ Key: 'k', VersionId: 'v' }] }).mockResolvedValueOnce({ Errors: [{ Code: 'AccessDenied' }] });
    await expect(new S3EvidenceStore({ send: failing } as never, 'b').deleteCase('c1')).rejects.toMatchObject({ code: 'EXTERNAL_API' });
  });

  test('dynamo repo pages through the chain and indexes', async () => {
    const c = await entries(2);
    const send = jest.fn()
      .mockResolvedValueOnce({ Items: [{ entry: c[0] }], LastEvaluatedKey: { pk: 'x' } })
      .mockResolvedValueOnce({ Items: [{ entry: c[1] }] })
      .mockResolvedValueOnce({ Items: [{ caseId: 'c1', openedAt: at }] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Items: [{ caseId: 'c1', ref: 'd1' }] });
    const repo = new DynamoCaseRepository({ send } as never, 'tbl');
    expect(await repo.loadChain('c1')).toEqual(c);
    expect((send.mock.calls[0][0] as QueryCommand).input.ConsistentRead).toBe(true);
    expect(await repo.listCases('u1')).toEqual([{ caseId: 'c1', openedAt: at }]);
    await repo.putIndex('dealerPhone', '+91', 'c1', 'd1');
    expect(await repo.findIndex('dealerPhone', '+91')).toEqual([{ caseId: 'c1', ref: 'd1' }]);
  });
});
