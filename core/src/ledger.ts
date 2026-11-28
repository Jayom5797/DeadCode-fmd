import { DomainError } from './errors';
import { LedgerEntry } from './schemas';

export const GENESIS_HASH = '0'.repeat(64);

/**
 * Deterministic JSON: object keys sorted, no whitespace. Rejects values that JSON cannot
 * represent faithfully (undefined, functions, NaN/Infinity, bigint) instead of dropping them.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new DomainError('INVALID_LEDGER_VALUE', 'Non-finite number in ledger payload', { value });
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
  }
  throw new DomainError('INVALID_LEDGER_VALUE', `Unsupported ${typeof value} in ledger payload`);
}

/** SHA-256 via Web Crypto, available in Node 22 and all current browsers. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface NewEntry {
  readonly at: string;
  readonly type: string;
  readonly payload: unknown;
  readonly evidenceIds: readonly string[];
}

async function hashOf(e: Omit<LedgerEntry, 'hash'>): Promise<string> {
  return sha256Hex(canonicalJson({ seq: e.seq, at: e.at, type: e.type, payload: e.payload, evidenceIds: e.evidenceIds, prevHash: e.prevHash }));
}

/** Returns a new chain with the entry appended; the input chain is not modified. */
export async function appendEntry(chain: readonly LedgerEntry[], entry: NewEntry): Promise<LedgerEntry[]> {
  const prev = chain[chain.length - 1];
  const draft = {
    seq: chain.length,
    at: entry.at,
    type: entry.type,
    payload: entry.payload,
    evidenceIds: [...entry.evidenceIds],
    prevHash: prev ? prev.hash : GENESIS_HASH,
  };
  const next = LedgerEntry.parse({ ...draft, hash: await hashOf(draft) });
  return [...chain, next];
}

export type ChainVerification =
  | { readonly valid: true; readonly length: number }
  | { readonly valid: false; readonly brokenAtSeq: number; readonly reason: 'seq' | 'prevHash' | 'hash' };

/** Recomputes every hash; any edit, insertion, deletion or reordering is detected. */
export async function verifyChain(chain: readonly LedgerEntry[]): Promise<ChainVerification> {
  let prevHash = GENESIS_HASH;
  for (let i = 0; i < chain.length; i++) {
    const e = chain[i];
    if (e.seq !== i) return { valid: false, brokenAtSeq: i, reason: 'seq' };
    if (e.prevHash !== prevHash) return { valid: false, brokenAtSeq: i, reason: 'prevHash' };
    if ((await hashOf(e)) !== e.hash) return { valid: false, brokenAtSeq: i, reason: 'hash' };
    prevHash = e.hash;
  }
  return { valid: true, length: chain.length };
}
