import { LedgerEntry } from '@findmydeal/core';

/** Persistence for case ledgers and lookup indexes. Implementations: DynamoCaseRepository, MemoryCaseRepository. */
export interface CaseRepository {
  loadChain(caseId: string): Promise<LedgerEntry[]>;
  /** Appends entries atomically. Must fail with CONFLICT if any seq already exists. */
  appendEntries(caseId: string, ownerId: string, entries: readonly LedgerEntry[]): Promise<void>;
  listCases(ownerId: string): Promise<{ caseId: string; openedAt: string }[]>;
  putIndex(kind: IndexKind, key: string, caseId: string, ref: string): Promise<void>;
  findIndex(kind: IndexKind, key: string): Promise<{ caseId: string; ref: string }[]>;
  /** Erases the case: every ledger entry, the owner index and the given lookup indexes. */
  deleteCase(caseId: string, ownerId: string, indexes: readonly { kind: IndexKind; key: string }[]): Promise<void>;
}

/**
 * dealerPhone: E.164 -> (case, dealerId). agreementToken: sha256(token) -> (case, agreementId). callRef: provider:externalCallId -> (case, quoteCallId).
 * waMessage: tenantId:WhatsApp message id -> (case, dealerId), so a gateway retry is not processed (and answered) twice.
 */
export type IndexKind = 'dealerPhone' | 'agreementToken' | 'callRef' | 'waMessage';

export interface EvidenceStore {
  put(caseId: string, evidenceId: string, body: Uint8Array, mimeType: string): Promise<{ s3Key: string; sha256: string }>;
  get(s3Key: string): Promise<Uint8Array>;
  /** Permanently deletes every stored version for the case (bypasses GOVERNANCE retention). Returns the count. */
  deleteCase(caseId: string): Promise<number>;
}

export interface Clock { now(): string }
export interface IdGenerator { id(prefix: string): string }

export const systemClock: Clock = { now: () => new Date().toISOString() };
export const randomIds: IdGenerator = { id: (prefix) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 20)}` };
