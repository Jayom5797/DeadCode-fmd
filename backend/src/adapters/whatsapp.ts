import { z } from 'zod';
import { AppError, notConfigured } from '../errors';

/**
 * Messaging port. Messages go out from the buyer's own linked WhatsApp (tenant = buyer user id),
 * through the WhatsApp Web gateway (whatsapp-gateway/, Baileys). No Meta API or templates.
 */
export interface Messenger {
  sendText(tenantId: string, toE164: string, text: string): Promise<string>;
}

export interface GatewaySettings {
  /** Public app URL; the gateway is served at <url>/wa behind the same CloudFront distribution. */
  readonly baseUrl: () => Promise<string>;
  /** Shared secret for backend-to-gateway calls. */
  readonly secret: () => Promise<string>;
}

const GatewayReply = z.object({ messageId: z.string().min(1) });
const GatewayErrorBody = z.object({ error: z.object({ code: z.string(), message: z.string(), action: z.string() }) });
/** Pacing in the gateway adds a few seconds per message; stay under the API Lambda's 29 s. */
const SEND_TIMEOUT_MS = 20_000;

export class GatewayMessenger implements Messenger {
  constructor(private readonly s: GatewaySettings, private readonly fetchImpl: typeof fetch = fetch) {}

  async sendText(tenantId: string, toE164: string, text: string): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${(await this.s.baseUrl()).replace(/\/$/, '')}/wa/internal/send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-fmd-gateway-secret': await this.s.secret() },
        body: JSON.stringify({ tenantId, toE164, content: { kind: 'text', text } }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('EXTERNAL_API', `WhatsApp gateway unreachable: ${(e as Error).message}`, 'Try again in a minute');
    }
    const body: unknown = await res.json().catch(() => null);
    if (res.ok) {
      const r = GatewayReply.safeParse(body);
      if (!r.success) throw new AppError('EXTERNAL_API', 'WhatsApp gateway reply had an unexpected shape', 'Report this');
      return r.data.messageId;
    }
    const err = GatewayErrorBody.safeParse(body);
    const msg = err.success ? err.data.error : { code: 'HTTP', message: `WhatsApp gateway returned HTTP ${res.status}`, action: 'Try again' };
    if (msg.code === 'NOT_LINKED') throw new AppError('NOT_CONFIGURED', msg.message, msg.action, { integration: 'WhatsApp' });
    if (msg.code === 'NOT_ON_WHATSAPP' || msg.code === 'VALIDATION') throw new AppError('VALIDATION', msg.message, msg.action);
    if (msg.code === 'LIMIT_EXCEEDED') throw new AppError('LIMIT_EXCEEDED', msg.message, msg.action);
    throw new AppError('EXTERNAL_API', msg.message, msg.action);
  }
}

/** Used when the gateway secret is not configured. */
export class UnconfiguredMessenger implements Messenger {
  sendText(): Promise<string> { return Promise.reject(notConfigured('WhatsApp gateway', 'GATEWAY_SECRET_ARN')); }
}

/** Body the gateway posts for each dealer message (POST /api/internal/whatsapp/inbound). */
export const GatewayInbound = z.object({
  tenantId: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  fromE164: z.string().regex(/^\+[1-9]\d{7,14}$/),
  waMessageId: z.string().min(1).max(128),
  at: z.string(),
  text: z.string().max(8000).nullable(),
  attachment: z.object({ fileBase64: z.string().min(1), mimeType: z.string(), filename: z.string().min(1).max(200) }).nullable(),
});
export type GatewayInbound = z.infer<typeof GatewayInbound>;
