import { appendEntry, LedgerEntry, verifyChain } from '@findmydeal/core';
import { AppError } from '../errors';
import { CaseState, reduce } from './caseState';
import { Actor, BuyerProfile, CaseEvent, Evidence } from './events';
import { CaseRepository, Clock, EvidenceStore, IdGenerator } from './ports';

interface StoredPayload { actor: Actor; event: CaseEvent }
export type EvidenceAdded = Extract<CaseEvent, { type: 'evidence.added' }>;

/**
 * Session layer: the only writer of case state.
 * load = verify hash chain + replay events; dispatch = validate + append atomically.
 */
export class CaseService {
  constructor(
    private readonly repo: CaseRepository,
    private readonly evidenceStore: EvidenceStore,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async open(actor: Actor, buyer: BuyerProfile): Promise<CaseState> {
    if (actor.kind !== 'buyer') throw new AppError('FORBIDDEN', 'Only buyers open cases', 'Sign in');
    const caseId = this.ids.id('case');
    return this.dispatchNew(caseId, actor, { type: 'case.opened', ownerId: actor.userId, buyer });
  }

  /** Loads state; buyers may only load their own cases. */
  async get(caseId: string, actor: Actor): Promise<CaseState> {
    const { state } = await this.load(caseId);
    if (actor.kind === 'buyer' && actor.userId !== state.ownerId) throw new AppError('NOT_FOUND', 'Case not found', 'Check the case link');
    return state;
  }

  async chain(caseId: string, actor: Actor): Promise<LedgerEntry[]> {
    await this.get(caseId, actor);
    return this.repo.loadChain(caseId);
  }

  async list(ownerId: string): Promise<{ caseId: string; openedAt: string }[]> {
    return this.repo.listCases(ownerId);
  }

  /** Applies events in order; all or nothing. */
  async dispatch(caseId: string, actor: Actor, events: readonly CaseEvent[]): Promise<CaseState> {
    const { state, chain } = await this.load(caseId);
    if (actor.kind === 'buyer' && actor.userId !== state.ownerId) throw new AppError('NOT_FOUND', 'Case not found', 'Check the case link');
    return this.commit(caseId, state, chain, actor, events);
  }

  /** Stores content in the evidence bucket and returns the evidence.added event to dispatch. */
  async storeEvidence(
    caseId: string, kind: Evidence['kind'], title: string, body: Uint8Array, mimeType: string, opts: { url?: string; dealerId?: string } = {},
  ): Promise<EvidenceAdded> {
    const evidenceId = this.ids.id('ev');
    const { s3Key, sha256 } = await this.evidenceStore.put(caseId, evidenceId, body, mimeType);
    return {
      type: 'evidence.added',
      evidence: { evidenceId, kind, title, s3Key, sha256, mimeType, at: this.clock.now(), ...(opts.url ? { url: opts.url } : {}), ...(opts.dealerId ? { dealerId: opts.dealerId } : {}) },
    };
  }

  async storeTextEvidence(caseId: string, kind: Evidence['kind'], title: string, text: string, opts: { url?: string; dealerId?: string } = {}): Promise<EvidenceAdded> {
    return this.storeEvidence(caseId, kind, title, new TextEncoder().encode(text), 'text/plain; charset=utf-8', opts);
  }

  async readEvidence(state: CaseState, evidenceId: string): Promise<Uint8Array> {
    const ev = state.evidence[evidenceId];
    if (!ev?.s3Key) throw new AppError('NOT_FOUND', 'Evidence has no stored content', 'Choose another evidence item', { evidenceId });
    const body = await this.evidenceStore.get(ev.s3Key);
    if (ev.sha256 && (await sha256Bytes(body)) !== ev.sha256) {
      throw new AppError('CONFLICT', 'Stored evidence does not match its recorded hash', 'Report this case; evidence may have been altered', { evidenceId });
    }
    return body;
  }

  /**
   * Permanently erases a case at the owner's request (DPDP Act 2023 s.12, right to erasure).
   * Evidence files go first so a partial failure can be retried; the ledger and indexes last.
   * WhatsApp media copies in the uploads bucket expire by lifecycle rule within 30 days.
   */
  async erase(caseId: string, actor: Actor): Promise<{ evidenceFilesDeleted: number }> {
    const state = await this.get(caseId, actor);
    if (actor.kind !== 'buyer') throw new AppError('FORBIDDEN', 'Only the buyer can delete a purchase', 'Sign in as the buyer');
    const indexes = [
      ...Object.values(state.dealers).filter((d) => d.phoneE164).map((d) => ({ kind: 'dealerPhone' as const, key: d.phoneE164! })),
      ...(state.agreement ? [{ kind: 'agreementToken' as const, key: state.agreement.tokenHash }] : []),
    ];
    const evidenceFilesDeleted = await this.evidenceStore.deleteCase(caseId);
    await this.repo.deleteCase(caseId, state.ownerId, indexes);
    console.info(JSON.stringify({ level: 'info', msg: 'case erased', caseId, evidenceFilesDeleted }));
    return { evidenceFilesDeleted };
  }

  newId(prefix: string): string {
    return this.ids.id(prefix);
  }

  now(): string {
    return this.clock.now();
  }

  private async dispatchNew(caseId: string, actor: Actor, event: CaseEvent): Promise<CaseState> {
    return this.commit(caseId, null, [], actor, [event]);
  }

  private async commit(caseId: string, start: CaseState | null, chain: LedgerEntry[], actor: Actor, events: readonly CaseEvent[]): Promise<CaseState> {
    let state = start;
    let next = chain;
    for (const raw of events) {
      const event = CaseEvent.parse(raw);
      const at = this.clock.now();
      state = reduce(state, caseId, at, actor, event);
      next = await appendEntry(next, { at, type: event.type, payload: { actor, event } satisfies StoredPayload, evidenceIds: evidenceIdsOf(event) });
    }
    if (!state) throw new AppError('VALIDATION', 'No events to apply', 'Send at least one change');
    await this.repo.appendEntries(caseId, state.ownerId, next.slice(chain.length));
    return state;
  }

  private async load(caseId: string): Promise<{ state: CaseState; chain: LedgerEntry[] }> {
    const chain = await this.repo.loadChain(caseId);
    if (!chain.length) throw new AppError('NOT_FOUND', 'Case not found', 'Check the case link');
    const v = await verifyChain(chain);
    if (!v.valid) throw new AppError('CONFLICT', `Case ledger failed verification at entry ${v.brokenAtSeq}`, 'Report this case; its record may have been altered', { ...v });
    let state: CaseState | null = null;
    for (const entry of chain) {
      const p = entry.payload as StoredPayload;
      state = reduce(state, caseId, entry.at, p.actor, CaseEvent.parse(p.event));
    }
    return { state: state!, chain };
  }
}

export async function sha256Bytes(body: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', body as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function evidenceIdsOf(e: CaseEvent): string[] {
  switch (e.type) {
    case 'evidence.added': return [e.evidence.evidenceId];
    case 'request.captured': case 'outreach.sent': case 'dealer.replied': case 'quote.followup': case 'payee.recorded':
    case 'agreement.issued': case 'agreement.accepted': case 'confirmation.requested': case 'counter.sent': case 'followup.sent':
    case 'dealer.located': case 'chat.replied':
      return [e.evidenceId];
    case 'items.extracted': return e.evidenceIds;
    case 'checklist.researched': return [...new Set(e.specs.flatMap((s) => s.sourceIds))];
    case 'observation.added': case 'spec.confirmed': case 'item.updated': return [e.sourceId];
    case 'quote.recorded': return e.quote.evidenceIds;
    case 'claims.recorded': return e.claims.map((c) => c.source.evidenceId);
    default: return [];
  }
}
