import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DeleteObjectsCommand, GetObjectCommand, ListObjectVersionsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { BatchWriteCommand, DynamoDBDocumentClient, PutCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { LedgerEntry } from '@findmydeal/core';
import { AppError } from '../errors';
import { sha256Bytes } from '../session/caseService';
import { CaseRepository, EvidenceStore, IndexKind } from '../session/ports';

/** DynamoDB TransactWriteItems limit. */
const MAX_TX_ITEMS = 100;
/** DynamoDB BatchWriteItem limit, and how often unprocessed items are retried. */
const BATCH_WRITE_MAX = 25;
const MAX_BATCH_RETRIES = 5;
const seqKey = (seq: number): string => `EVT#${String(seq).padStart(8, '0')}`;

/**
 * Single-table layout:
 *   CASE#<id> / EVT#<seq>     ledger entry (conditional put: never overwritten)
 *   OWNER#<id> / CASE#<id>    case index for the owner
 *   IDX#<kind>#<key> / CASE#<id>  lookup indexes
 */
export class DynamoCaseRepository implements CaseRepository {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}

  async loadChain(caseId: string): Promise<LedgerEntry[]> {
    const out: LedgerEntry[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :evt)',
        ExpressionAttributeValues: { ':pk': `CASE#${caseId}`, ':evt': 'EVT#' },
        ExclusiveStartKey,
        ConsistentRead: true,
      }));
      out.push(...(r.Items ?? []).map((i) => LedgerEntry.parse(i.entry)));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }

  async appendEntries(caseId: string, ownerId: string, entries: readonly LedgerEntry[]): Promise<void> {
    if (!entries.length) return;
    if (entries.length + 1 > MAX_TX_ITEMS) throw new AppError('VALIDATION', 'Too many changes at once', 'Split the change into smaller steps');
    const puts = entries.map((entry) => ({
      Put: { TableName: this.table, Item: { pk: `CASE#${caseId}`, sk: seqKey(entry.seq), entry }, ConditionExpression: 'attribute_not_exists(pk)' },
    }));
    const opened = entries[0].seq === 0
      ? [{ Put: { TableName: this.table, Item: { pk: `OWNER#${ownerId}`, sk: `CASE#${caseId}`, caseId, openedAt: entries[0].at } } }]
      : [];
    try {
      await this.db.send(new TransactWriteCommand({ TransactItems: [...puts, ...opened] }));
    } catch (e) {
      if (e instanceof TransactionCanceledException || e instanceof ConditionalCheckFailedException) {
        throw new AppError('CONFLICT', 'The case changed while you were working', 'Reload the case and try again');
      }
      throw e;
    }
  }

  async deleteCase(caseId: string, ownerId: string, indexes: readonly { kind: IndexKind; key: string }[]): Promise<void> {
    const keys: { pk: string; sk: string }[] = [
      { pk: `OWNER#${ownerId}`, sk: `CASE#${caseId}` },
      ...indexes.map((i) => ({ pk: `IDX#${i.kind}#${i.key}`, sk: `CASE#${caseId}` })),
    ];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': `CASE#${caseId}` },
        ProjectionExpression: 'pk, sk',
        ExclusiveStartKey,
      }));
      keys.push(...(r.Items ?? []).map((i) => ({ pk: String(i.pk), sk: String(i.sk) })));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    for (let i = 0; i < keys.length; i += BATCH_WRITE_MAX) {
      let pending: Record<string, unknown>[] | undefined = keys.slice(i, i + BATCH_WRITE_MAX).map((Key) => ({ DeleteRequest: { Key } }));
      for (let attempt = 0; pending?.length; attempt++) {
        if (attempt >= MAX_BATCH_RETRIES) throw new AppError('EXTERNAL_API', 'Could not finish deleting the purchase', 'Try deleting again; nothing has been restored');
        const r: { UnprocessedItems?: Record<string, Record<string, unknown>[]> } = await this.db.send(new BatchWriteCommand({ RequestItems: { [this.table]: pending as never } }));
        pending = r.UnprocessedItems?.[this.table];
      }
    }
  }

  async listCases(ownerId: string): Promise<{ caseId: string; openedAt: string }[]> {
    const r = await this.db.send(new QueryCommand({
      TableName: this.table, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': `OWNER#${ownerId}` }, ScanIndexForward: false, Limit: 100,
    }));
    return (r.Items ?? []).map((i) => ({ caseId: String(i.caseId), openedAt: String(i.openedAt) }));
  }

  async putIndex(kind: IndexKind, key: string, caseId: string, ref: string): Promise<void> {
    await this.db.send(new PutCommand({ TableName: this.table, Item: { pk: `IDX#${kind}#${key}`, sk: `CASE#${caseId}`, caseId, ref } }));
  }

  async findIndex(kind: IndexKind, key: string): Promise<{ caseId: string; ref: string }[]> {
    const r = await this.db.send(new QueryCommand({ TableName: this.table, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': `IDX#${kind}#${key}` } }));
    return (r.Items ?? []).map((i) => ({ caseId: String(i.caseId), ref: String(i.ref) }));
  }
}

/** Evidence bucket writes. The bucket has Object Lock (GOVERNANCE) so stored evidence cannot be silently replaced. */
export class S3EvidenceStore implements EvidenceStore {
  constructor(private readonly s3: S3Client, private readonly bucket: string) {}

  async put(caseId: string, evidenceId: string, body: Uint8Array, mimeType: string): Promise<{ s3Key: string; sha256: string }> {
    const sha256 = await sha256Bytes(body);
    const s3Key = `cases/${caseId}/${evidenceId}`;
    await this.s3.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: s3Key,
      Body: body,
      ContentType: mimeType,
      ChecksumSHA256: Buffer.from(sha256, 'hex').toString('base64'),
      Metadata: { sha256 },
    }));
    return { s3Key, sha256 };
  }

  async get(s3Key: string): Promise<Uint8Array> {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: s3Key }));
    if (!r.Body) throw new AppError('NOT_FOUND', 'Evidence content missing', 'Report this case', { s3Key });
    return r.Body.transformToByteArray();
  }

  async deleteCase(caseId: string): Promise<number> {
    let deleted = 0;
    let KeyMarker: string | undefined;
    let VersionIdMarker: string | undefined;
    do {
      const page = await this.s3.send(new ListObjectVersionsCommand({ Bucket: this.bucket, Prefix: `cases/${caseId}/`, KeyMarker, VersionIdMarker }));
      const objects = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].map((v) => ({ Key: v.Key!, VersionId: v.VersionId }));
      if (objects.length) {
        const r = await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, BypassGovernanceRetention: true, Delete: { Objects: objects, Quiet: true } }));
        if (r.Errors?.length) throw new AppError('EXTERNAL_API', `${r.Errors.length} evidence files could not be deleted`, 'Try deleting again', { first: r.Errors[0].Code });
        deleted += objects.length;
      }
      KeyMarker = page.NextKeyMarker;
      VersionIdMarker = page.NextVersionIdMarker;
    } while (KeyMarker || VersionIdMarker);
    return deleted;
  }
}

// ---------- In-memory implementations (tests and local runs) ----------

export class MemoryCaseRepository implements CaseRepository {
  readonly chains = new Map<string, LedgerEntry[]>();
  private readonly owners = new Map<string, { caseId: string; openedAt: string }[]>();
  private readonly indexes = new Map<string, { caseId: string; ref: string }[]>();

  async loadChain(caseId: string): Promise<LedgerEntry[]> { return [...(this.chains.get(caseId) ?? [])]; }

  async appendEntries(caseId: string, ownerId: string, entries: readonly LedgerEntry[]): Promise<void> {
    const chain = this.chains.get(caseId) ?? [];
    if (entries.length && entries[0].seq !== chain.length) throw new AppError('CONFLICT', 'The case changed while you were working', 'Reload the case and try again');
    this.chains.set(caseId, [...chain, ...entries]);
    if (entries[0]?.seq === 0) this.owners.set(ownerId, [{ caseId, openedAt: entries[0].at }, ...(this.owners.get(ownerId) ?? [])]);
  }

  async listCases(ownerId: string): Promise<{ caseId: string; openedAt: string }[]> { return this.owners.get(ownerId) ?? []; }

  async deleteCase(caseId: string, ownerId: string, indexes: readonly { kind: IndexKind; key: string }[]): Promise<void> {
    this.chains.delete(caseId);
    this.owners.set(ownerId, (this.owners.get(ownerId) ?? []).filter((c) => c.caseId !== caseId));
    for (const i of indexes) {
      const k = `${i.kind}#${i.key}`;
      this.indexes.set(k, (this.indexes.get(k) ?? []).filter((x) => x.caseId !== caseId));
    }
  }

  async putIndex(kind: IndexKind, key: string, caseId: string, ref: string): Promise<void> {
    const k = `${kind}#${key}`;
    this.indexes.set(k, [...(this.indexes.get(k) ?? []).filter((x) => x.caseId !== caseId), { caseId, ref }]);
  }

  async findIndex(kind: IndexKind, key: string): Promise<{ caseId: string; ref: string }[]> { return this.indexes.get(`${kind}#${key}`) ?? []; }
}

export class MemoryEvidenceStore implements EvidenceStore {
  readonly objects = new Map<string, Uint8Array>();
  async put(caseId: string, evidenceId: string, body: Uint8Array, _mimeType: string): Promise<{ s3Key: string; sha256: string }> {
    const s3Key = `cases/${caseId}/${evidenceId}`;
    this.objects.set(s3Key, body);
    return { s3Key, sha256: await sha256Bytes(body) };
  }
  async get(s3Key: string): Promise<Uint8Array> {
    const b = this.objects.get(s3Key);
    if (!b) throw new AppError('NOT_FOUND', 'Evidence content missing', 'Report this case', { s3Key });
    return b;
  }
  async deleteCase(caseId: string): Promise<number> {
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(`cases/${caseId}/`));
    keys.forEach((k) => this.objects.delete(k));
    return keys.length;
  }
}
