import { BatchGetCommand, BatchWriteCommand, DeleteCommand, DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { AuthenticationCreds, AuthenticationState, BufferJSON, initAuthCreds, proto, SignalDataTypeMap } from '@whiskeysockets/baileys';

/**
 * Per-tenant WhatsApp credentials in DynamoDB, one item per key, so sessions survive server
 * restarts and replacement. Mirrors Baileys' useMultiFileAuthState (same keys, same JSON encoding).
 *
 *   WA#<tenant> / creds              linked-device credentials
 *   WA#<tenant> / key#<type>#<id>    signal keys
 *   WAREG       / <tenant>           registry of linked tenants, used to restore sessions on start
 */
export interface KeyValueStore {
  get(pk: string, sk: string): Promise<string | null>;
  getMany(pk: string, sks: readonly string[]): Promise<Map<string, string>>;
  putMany(pk: string, items: readonly { sk: string; value: string }[]): Promise<void>;
  deleteMany(pk: string, sks: readonly string[]): Promise<void>;
  deletePartition(pk: string): Promise<void>;
  list(pk: string): Promise<{ sk: string; value: string }[]>;
}

export const credsPk = (tenantId: string): string => `WA#${tenantId}`;
export const REGISTRY_PK = 'WAREG';

export interface TenantAuth {
  readonly state: AuthenticationState;
  saveCreds(): Promise<void>;
  /** Removes every stored key for the tenant (after logout). */
  clear(): Promise<void>;
}

export async function useStoredAuthState(store: KeyValueStore, tenantId: string): Promise<TenantAuth> {
  const pk = credsPk(tenantId);
  const raw = await store.get(pk, 'creds');
  const creds: AuthenticationCreds = raw ? JSON.parse(raw, BufferJSON.reviver) : initAuthCreds();
  const keySk = (type: string, id: string): string => `key#${type}#${id}`;
  return {
    state: {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]): Promise<{ [id: string]: SignalDataTypeMap[T] }> => {
          const found = await store.getMany(pk, ids.map((id) => keySk(type, id)));
          const out: { [id: string]: SignalDataTypeMap[T] } = {};
          for (const id of ids) {
            const v = found.get(keySk(type, id));
            if (!v) continue;
            let value = JSON.parse(v, BufferJSON.reviver);
            if (type === 'app-state-sync-key') value = proto.Message.AppStateSyncKeyData.fromObject(value);
            out[id] = value;
          }
          return out;
        },
        set: async (data) => {
          const puts: { sk: string; value: string }[] = [];
          const dels: string[] = [];
          for (const type of Object.keys(data) as (keyof SignalDataTypeMap)[]) {
            for (const [id, value] of Object.entries(data[type] ?? {})) {
              if (value) puts.push({ sk: keySk(type, id), value: JSON.stringify(value, BufferJSON.replacer) });
              else dels.push(keySk(type, id));
            }
          }
          await Promise.all([puts.length ? store.putMany(pk, puts) : undefined, dels.length ? store.deleteMany(pk, dels) : undefined]);
        },
      },
    },
    saveCreds: () => store.putMany(pk, [{ sk: 'creds', value: JSON.stringify(creds, BufferJSON.replacer) }]),
    clear: () => store.deletePartition(pk),
  };
}

export interface RegistryEntry { readonly phoneE164: string | null; readonly linkedAt: string }

export const registry = {
  list: async (store: KeyValueStore): Promise<{ tenantId: string; entry: RegistryEntry }[]> =>
    (await store.list(REGISTRY_PK)).map((i) => ({ tenantId: i.sk, entry: JSON.parse(i.value) as RegistryEntry })),
  put: (store: KeyValueStore, tenantId: string, entry: RegistryEntry): Promise<void> => store.putMany(REGISTRY_PK, [{ sk: tenantId, value: JSON.stringify(entry) }]),
  remove: (store: KeyValueStore, tenantId: string): Promise<void> => store.deleteMany(REGISTRY_PK, [tenantId]),
};

/** DynamoDB BatchGetItem / BatchWriteItem limits, and retries for unprocessed items. */
const BATCH_GET_MAX = 100;
const BATCH_WRITE_MAX = 25;
const MAX_BATCH_RETRIES = 5;

export class DynamoKeyValueStore implements KeyValueStore {
  constructor(private readonly db: DynamoDBDocumentClient, private readonly table: string) {}

  async get(pk: string, sk: string): Promise<string | null> {
    const r = await this.db.send(new GetCommand({ TableName: this.table, Key: { pk, sk }, ConsistentRead: true }));
    return typeof r.Item?.v === 'string' ? r.Item.v : null;
  }

  async getMany(pk: string, sks: readonly string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (let i = 0; i < sks.length; i += BATCH_GET_MAX) {
      let keys: Record<string, unknown>[] | undefined = [...new Set(sks.slice(i, i + BATCH_GET_MAX))].map((sk) => ({ pk, sk }));
      for (let attempt = 0; keys?.length; attempt++) {
        if (attempt >= MAX_BATCH_RETRIES) throw new Error('DynamoDB batch get did not complete');
        const r = await this.db.send(new BatchGetCommand({ RequestItems: { [this.table]: { Keys: keys, ConsistentRead: true } } }));
        for (const item of r.Responses?.[this.table] ?? []) out.set(String(item.sk), String(item.v));
        keys = r.UnprocessedKeys?.[this.table]?.Keys as Record<string, unknown>[] | undefined;
      }
    }
    return out;
  }

  putMany(pk: string, items: readonly { sk: string; value: string }[]): Promise<void> {
    return this.batchWrite(items.map(({ sk, value }) => ({ PutRequest: { Item: { pk, sk, v: value } } })));
  }

  deleteMany(pk: string, sks: readonly string[]): Promise<void> {
    return this.batchWrite(sks.map((sk) => ({ DeleteRequest: { Key: { pk, sk } } })));
  }

  async deletePartition(pk: string): Promise<void> {
    const sks = (await this.list(pk)).map((i) => i.sk);
    if (sks.length) await this.deleteMany(pk, sks);
    await this.db.send(new DeleteCommand({ TableName: this.table, Key: { pk, sk: 'creds' } }));
  }

  async list(pk: string): Promise<{ sk: string; value: string }[]> {
    const out: { sk: string; value: string }[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const r = await this.db.send(new QueryCommand({ TableName: this.table, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': pk }, ExclusiveStartKey }));
      out.push(...(r.Items ?? []).map((i) => ({ sk: String(i.sk), value: String(i.v) })));
      ExclusiveStartKey = r.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return out;
  }

  private async batchWrite(requests: Record<string, unknown>[]): Promise<void> {
    // Last write wins within one batch call: DynamoDB rejects duplicate keys in a single batch.
    const byKey = new Map<string, Record<string, unknown>>();
    for (const r of requests) {
      const key = (r.PutRequest as { Item: { pk: string; sk: string } } | undefined)?.Item ?? (r.DeleteRequest as { Key: { pk: string; sk: string } }).Key;
      byKey.set(`${key.pk}|${key.sk}`, r);
    }
    const unique = [...byKey.values()];
    for (let i = 0; i < unique.length; i += BATCH_WRITE_MAX) {
      let pending: Record<string, unknown>[] | undefined = unique.slice(i, i + BATCH_WRITE_MAX);
      for (let attempt = 0; pending?.length; attempt++) {
        if (attempt >= MAX_BATCH_RETRIES) throw new Error('DynamoDB batch write did not complete');
        const r = await this.db.send(new BatchWriteCommand({ RequestItems: { [this.table]: pending as never } }));
        pending = r.UnprocessedItems?.[this.table] as Record<string, unknown>[] | undefined;
      }
    }
  }
}

/** In-memory store for tests and local runs. */
export class MemoryKeyValueStore implements KeyValueStore {
  readonly data = new Map<string, Map<string, string>>();
  private part(pk: string): Map<string, string> { let p = this.data.get(pk); if (!p) { p = new Map(); this.data.set(pk, p); } return p; }
  async get(pk: string, sk: string): Promise<string | null> { return this.part(pk).get(sk) ?? null; }
  async getMany(pk: string, sks: readonly string[]): Promise<Map<string, string>> { const p = this.part(pk); return new Map(sks.filter((s) => p.has(s)).map((s) => [s, p.get(s)!])); }
  async putMany(pk: string, items: readonly { sk: string; value: string }[]): Promise<void> { const p = this.part(pk); items.forEach((i) => p.set(i.sk, i.value)); }
  async deleteMany(pk: string, sks: readonly string[]): Promise<void> { const p = this.part(pk); sks.forEach((s) => p.delete(s)); }
  async deletePartition(pk: string): Promise<void> { this.data.delete(pk); }
  async list(pk: string): Promise<{ sk: string; value: string }[]> { return [...this.part(pk).entries()].map(([sk, value]) => ({ sk, value })); }
}

/** Cheap existence check without loading credentials. */
export async function hasStoredCreds(store: KeyValueStore, tenantId: string): Promise<boolean> {
  return (await store.get(credsPk(tenantId), 'creds')) !== null;
}

