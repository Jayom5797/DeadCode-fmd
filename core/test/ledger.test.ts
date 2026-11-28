import { appendEntry, canonicalJson, DomainError, GENESIS_HASH, LedgerEntry, sha256Hex, verifyChain } from '../src';

const at = '2025-01-10T08:00:00Z';

async function chainOf(n: number): Promise<LedgerEntry[]> {
  let chain: LedgerEntry[] = [];
  for (let i = 0; i < n; i++) chain = await appendEntry(chain, { at, type: 'quote.received', payload: { i, amount: 4800 }, evidenceIds: [`E${i}`] });
  return chain;
}

describe('canonicalJson', () => {
  test('sorts keys at every level', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe('{"a":{"c":null,"d":[2,{"x":2,"y":1}]},"b":1}');
  });
  test('rejects values JSON would silently change', () => {
    expect(() => canonicalJson({ a: undefined })).toThrow(DomainError);
    expect(() => canonicalJson(Number.NaN)).toThrow(DomainError);
    expect(() => canonicalJson(10n)).toThrow(DomainError);
  });
});

describe('ledger', () => {
  test('sha256 known vector', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  test('chain links from genesis and verifies', async () => {
    const chain = await chainOf(3);
    expect(chain[0].prevHash).toBe(GENESIS_HASH);
    expect(chain[2].prevHash).toBe(chain[1].hash);
    expect(await verifyChain(chain)).toEqual({ valid: true, length: 3 });
  });

  test('append does not mutate the input chain', async () => {
    const chain = await chainOf(1);
    await appendEntry(chain, { at, type: 'deal.approved', payload: {}, evidenceIds: [] });
    expect(chain).toHaveLength(1);
  });

  test('detects an edited payload', async () => {
    const chain = await chainOf(3);
    chain[1] = { ...chain[1], payload: { i: 1, amount: 4700 } };
    expect(await verifyChain(chain)).toEqual({ valid: false, brokenAtSeq: 1, reason: 'hash' });
  });

  test('detects a deleted entry', async () => {
    const chain = await chainOf(3);
    chain.splice(1, 1);
    expect(await verifyChain(chain)).toEqual({ valid: false, brokenAtSeq: 1, reason: 'seq' });
  });

  test('detects a re-linked entry', async () => {
    const chain = await chainOf(2);
    chain[1] = { ...chain[1], prevHash: GENESIS_HASH };
    expect(await verifyChain(chain)).toEqual({ valid: false, brokenAtSeq: 1, reason: 'prevHash' });
  });

  test('rejects invalid entry types', async () => {
    await expect(appendEntry([], { at, type: 'Bad Type', payload: {}, evidenceIds: [] })).rejects.toThrow();
  });
});
