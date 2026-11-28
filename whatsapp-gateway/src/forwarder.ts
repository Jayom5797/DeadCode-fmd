import type { Logger } from 'pino';
import type { InboundMessage } from './sessions.js';

/** Delivery attempts to the backend per inbound message, with backoff 1 s, 3 s, 9 s. */
export const FORWARD_ATTEMPTS = 4;
const FORWARD_TIMEOUT_MS = 28_000;

export interface ForwarderDeps {
  readonly backendBaseUrl: () => Promise<string>;
  readonly secret: () => Promise<string>;
  readonly logger: Logger;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * Sends each dealer message to the backend (POST /api/internal/whatsapp/inbound), which routes it
 * to the buyer's open purchase. 4xx answers are final (logged); 5xx and network errors are retried.
 */
export function createForwarder(deps: ForwarderDeps): (m: InboundMessage) => Promise<'delivered' | 'rejected' | 'failed'> {
  const f = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  return async (m) => {
    const body = JSON.stringify({
      tenantId: m.tenantId, fromE164: m.fromE164, waMessageId: m.waMessageId, at: m.at, text: m.text,
      attachment: m.attachment ? { fileBase64: m.attachment.body.toString('base64'), mimeType: m.attachment.mimeType, filename: m.attachment.filename } : null,
    });
    const log = deps.logger.child({ tenantId: m.tenantId, waMessageId: m.waMessageId });
    for (let attempt = 1; attempt <= FORWARD_ATTEMPTS; attempt++) {
      try {
        const r = await f(`${(await deps.backendBaseUrl()).replace(/\/$/, '')}/api/internal/whatsapp/inbound`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-fmd-gateway-secret': await deps.secret() }, body, signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
        });
        if (r.ok) { log.info({ result: await r.text() }, 'inbound delivered'); return 'delivered'; }
        if (r.status < 500) { log.warn({ status: r.status, body: (await r.text()).slice(0, 300) }, 'inbound rejected by backend'); return 'rejected'; }
        log.warn({ status: r.status, attempt }, 'backend error; retrying');
      } catch (e) {
        log.warn({ err: (e as Error).message, attempt }, 'backend unreachable; retrying');
      }
      if (attempt < FORWARD_ATTEMPTS) await sleep(1000 * 3 ** (attempt - 1));
    }
    log.error('inbound message could not be delivered to the backend');
    return 'failed';
  };
}
