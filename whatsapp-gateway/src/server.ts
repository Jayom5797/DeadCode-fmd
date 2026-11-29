import { timingSafeEqual } from 'node:crypto';
import { createServer, Server as HttpServer } from 'node:http';
import express, { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { Server as IoServer } from 'socket.io';
import { z } from 'zod';
import { BASE_PATH, SOCKET_PATH } from './config.js';
import { GatewayError } from './errors.js';
import { assertTenantId } from './phone.js';
import { SessionManager } from './sessions.js';

/** Verifies a buyer's Cognito ID token and returns the tenant id (the user's "sub"). */
export type TokenVerifier = (token: string) => Promise<string>;

/** Base64 of the largest attachment the backend sends (4 MB file â‰ˆ 5.4 MB base64). */
const MAX_JSON_BODY = '6mb';
const E164 = z.string().regex(/^\+[1-9]\d{7,14}$/);

const SendBody = z.object({
  tenantId: z.string(),
  toE164: E164,
  content: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('text'), text: z.string().min(1).max(4096) }),
    z.object({ kind: z.literal('image'), base64: z.string().min(1), mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']), caption: z.string().max(1024).optional() }),
    z.object({ kind: z.literal('pdf'), base64: z.string().min(1), filename: z.string().min(1).max(200), caption: z.string().max(1024).optional() }),
  ]),
});

/** Numbers checked per request; a purchase rarely has more dealers than this. */
const MAX_CHECK_NUMBERS = 20;
const CheckBody = z.object({ tenantId: z.string(), numbers: z.array(E164).min(1).max(MAX_CHECK_NUMBERS) });

const ConnectBody = z.discriminatedUnion('method', [
  z.object({ method: z.literal('qr') }),
  z.object({ method: z.literal('pairing'), phoneE164: E164 }),
]);

export interface ServerDeps {
  readonly manager: SessionManager;
  readonly verify: TokenVerifier;
  /** Shared secret for backend-to-gateway calls. */
  readonly internalSecret: () => Promise<string>;
  readonly logger: Logger;
}

/**
 * HTTP + Socket.IO under /wa (behind CloudFront on the app's domain):
 *   GET  /wa/health
 *   GET  /wa/api/status | POST /wa/api/connect | /wa/api/reconnect | /wa/api/disconnect   (buyer token)
 *   POST /wa/internal/send | /wa/internal/check                                          (shared secret)
 *   Socket.IO at /wa/socket.io: auth.token = buyer token; server emits "wa:state".
 */
export function createGatewayServer(deps: ServerDeps): { http: HttpServer; io: IoServer } {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: MAX_JSON_BODY }));

  const tenantOf = async (req: Request): Promise<string> => {
    const h = req.header('authorization') ?? '';
    if (!h.startsWith('Bearer ')) throw new GatewayError(401, 'FORBIDDEN', 'Not signed in', 'Sign in again');
    try { return assertTenantId(await deps.verify(h.slice(7))); } catch (e) {
      if (e instanceof GatewayError) throw e;
      throw new GatewayError(401, 'FORBIDDEN', 'Session expired', 'Sign in again');
    }
  };
  const requireSecret = async (req: Request): Promise<void> => {
    const given = Buffer.from(req.header('x-fmd-gateway-secret') ?? '');
    const expected = Buffer.from(await deps.internalSecret());
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new GatewayError(403, 'FORBIDDEN', 'Forbidden', 'Internal endpoint');
  };
  const parse = <T>(schema: z.ZodType<T>, v: unknown): T => {
    const r = schema.safeParse(v);
    if (!r.success) throw new GatewayError(400, 'VALIDATION', r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), 'Correct the request');
    return r.data;
  };

  app.get(`${BASE_PATH}/health`, (_req, res) => { res.json({ ok: true }); });
  app.get(`${BASE_PATH}/api/status`, async (req, res) => { res.json(deps.manager.state(await tenantOf(req))); });
  app.post(`${BASE_PATH}/api/connect`, async (req, res) => { res.json(await deps.manager.connect(await tenantOf(req), parse(ConnectBody, req.body))); });
  app.post(`${BASE_PATH}/api/reconnect`, async (req, res) => { res.json(await deps.manager.reconnect(await tenantOf(req))); });
  app.post(`${BASE_PATH}/api/disconnect`, async (req, res) => { res.json(await deps.manager.disconnect(await tenantOf(req))); });
  app.post(`${BASE_PATH}/internal/send`, async (req, res) => {
    await requireSecret(req);
    const b = parse(SendBody, req.body);
    const tenantId = assertTenantId(b.tenantId);
    const c = b.content;
    const content = c.kind === 'text' ? c
      : c.kind === 'image' ? { kind: 'image' as const, body: Buffer.from(c.base64, 'base64'), mimeType: c.mimeType, caption: c.caption }
        : { kind: 'pdf' as const, body: Buffer.from(c.base64, 'base64'), filename: c.filename, caption: c.caption };
    res.json({ messageId: await deps.manager.send(tenantId, b.toE164, content) });
  });
  app.post(`${BASE_PATH}/internal/check`, async (req, res) => {
    await requireSecret(req);
    const b = parse(CheckBody, req.body);
    res.json({ results: await deps.manager.check(assertTenantId(b.tenantId), b.numbers) });
  });
  app.use((_req, res) => { res.status(404).json(new GatewayError(404, 'NOT_FOUND', 'Not found', 'Check the URL').toJSON()); });
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof GatewayError) { res.status(err.status).json(err.toJSON()); return; }
    if ((err as { type?: string }).type === 'entity.too.large') { res.status(413).json({ error: { code: 'VALIDATION', message: 'Attachment too large', action: 'Send a file under 4 MB' } }); return; }
    deps.logger.error({ err }, 'unhandled gateway error');
    res.status(500).json({ error: { code: 'INTERNAL', message: 'WhatsApp gateway error', action: 'Try again; if it repeats, reconnect WhatsApp' } });
  });

  const http = createServer(app);
  // Same origin behind CloudFront, so no CORS is configured.
  const io = new IoServer(http, { path: SOCKET_PATH, serveClient: false });
  io.use((socket, next) => {
    const token = (socket.handshake.auth as { token?: unknown }).token;
    if (typeof token !== 'string') { next(new Error('Not signed in')); return; }
    deps.verify(token).then((sub) => { socket.data.tenantId = assertTenantId(sub); next(); }).catch(() => next(new Error('Session expired')));
  });
  io.on('connection', (socket) => {
    const tenantId = socket.data.tenantId as string;
    void socket.join(tenantId);
    socket.emit('wa:state', deps.manager.state(tenantId));
  });
  deps.manager.on('state', (tenantId: string, state: unknown) => { io.to(tenantId).emit('wa:state', state); });
  return { http, io };
}
