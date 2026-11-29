import { timingSafeEqual } from 'node:crypto';
import { Unit, verifyChain } from '@findmydeal/core';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { z } from 'zod';
import { TwilioProvider } from '../adapters/calling';
import { GatewayInbound } from '../adapters/whatsapp';
import { QuoteCallService } from '../app/calls';
import { ProcurementService } from '../app/procurement';
import { AppError } from '../errors';
import { CaseService } from '../session/caseService';
import { Actor, BuyerProfile, Mandate } from '../session/events';

type Event = APIGatewayProxyEventV2WithJWTAuthorizer;
type Handler = (ctx: Ctx) => Promise<unknown>;
interface Ctx { readonly params: Record<string, string>; readonly body: unknown; readonly actor: Actor; readonly event: Event; readonly query: Record<string, string | undefined> }

/** Non-JSON response (TwiML for Twilio). */
export class RawResponse { constructor(public readonly contentType: string, public readonly body: string) {} }
interface Route { readonly method: string; readonly pattern: RegExp; readonly keys: string[]; readonly handler: Handler; readonly access: Access }
type Access = 'buyer' | 'public' | 'internal';

/** Largest JSON body accepted (base64 uploads included). API Gateway caps payloads at 10 MB; Lambda at 6 MB. */
export const MAX_BODY_BYTES = 5_900_000;

const b64 = z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(MAX_BODY_BYTES);
const decode = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));
const parse = <T>(schema: z.ZodType<T>, v: unknown): T => {
  const r = schema.safeParse(v);
  if (!r.success) throw new AppError('VALIDATION', 'Request is invalid', 'Correct the highlighted fields', { issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  return r.data;
};

/** internalSecret: shared with the WhatsApp gateway for /internal/* calls. */
export function createRouter(svc: ProcurementService, cases: CaseService, internalSecret: () => Promise<string>, calls?: CallsWiring) {
  const routes: Route[] = [];
  const add = (method: string, path: string, handler: Handler, access: Access = 'buyer'): void => {
    const keys: string[] = [];
    const pattern = new RegExp(`^${path.replace(/\{(\w+)\}/g, (_m, k: string) => { keys.push(k); return '([^/]+)'; })}$`);
    routes.push({ method, pattern, keys, handler, access });
  };

  // Case
  add('POST', '/cases', ({ actor, body }) => svc.open(actor, parse(BuyerProfile, body)));
  // Buyer-only (JWT): finds the shop or delivery address on OpenStreetMap for the buyer to confirm.
  add('POST', '/places/find', ({ body }) => svc.findPlace(parse(z.object({ query: z.string().trim().min(3).max(200) }), body).query));
  add('GET', '/cases', ({ actor }) => cases.list(buyerId(actor)));
  add('GET', '/cases/{caseId}', ({ actor, params }) => svc.view(params.caseId, actor));
  add('GET', '/cases/{caseId}/ledger', async ({ actor, params }) => {
    const chain = await cases.chain(params.caseId, actor);
    return { entries: chain, verification: await verifyChain(chain) };
  });
  add('GET', '/cases/{caseId}/evidence/{evidenceId}', ({ actor, params }) => svc.evidence(params.caseId, actor, params.evidenceId));
  add('DELETE', '/cases/{caseId}', ({ actor, params, body }) => {
    parse(z.object({ confirm: z.literal('DELETE') }), body);
    return cases.erase(params.caseId, actor);
  });
  add('POST', '/cases/{caseId}/cancel', ({ actor, params, body }) => svc.cancel(params.caseId, actor, parse(z.object({ reason: z.string().min(1).max(500) }), body).reason));

  // Phase 1
  add('GET', '/speech/status', async () => ({ serverSpeech: await svc.speechAvailable() }));
  add('POST', '/speech', ({ body }) => {
    const b = parse(z.object({ audioBase64: b64, mimeType: z.string().regex(/^audio\/[\w.+-]+(;.*)?$/), languageCode: z.string().nullable() }), body);
    return svc.transcribe(decode(b.audioBase64), b.mimeType, b.languageCode);
  });
  add('POST', '/cases/{caseId}/request', ({ actor, params, body }) => {
    const b = parse(z.object({ transcript: z.string().min(1).max(4000), language: z.string().min(2).max(16) }), body);
    return svc.captureRequest(params.caseId, actor, b.transcript, b.language);
  });
  add('POST', '/cases/{caseId}/lines/{lineId}/research', ({ actor, params }) => svc.researchLine(params.caseId, actor, params.lineId));
  add('POST', '/cases/{caseId}/uploads', ({ actor, params, body }) => {
    const b = parse(z.object({ fileBase64: b64, mimeType: z.string(), kind: z.enum(['bill', 'photo']), filename: z.string().min(1).max(200) }), body);
    return svc.addUpload(params.caseId, actor, decode(b.fileBase64), b.mimeType, b.kind, b.filename);
  });
  add('POST', '/cases/{caseId}/lines/{lineId}/answers', ({ actor, params, body }) => {
    const b = parse(z.object({ key: z.string().regex(/^[a-z][a-zA-Z0-9]*$/), value: z.string().min(1).max(200), label: z.string().min(1).max(80).optional() }), body);
    return svc.answerSpec(params.caseId, actor, params.lineId, b.key, b.value, b.label);
  });
  add('POST', '/cases/{caseId}/lines/{lineId}/confirm', ({ actor, params, body }) => {
    const b = parse(z.object({ key: z.string().min(1), value: z.string().min(1).max(200), sourceId: z.string().min(1) }), body);
    return svc.confirmObserved(params.caseId, actor, params.lineId, b.key, b.value, b.sourceId);
  });
  add('POST', '/cases/{caseId}/lines/{lineId}/quantity', ({ actor, params, body }) => {
    const b = parse(z.object({ total: z.number().int().positive().optional(), perUsageUnit: z.number().int().positive().optional(), unit: Unit }), body);
    return svc.setQuantity(params.caseId, actor, params.lineId, { total: b.total, perUsageUnit: b.perUsageUnit }, b.unit);
  });
  add('POST', '/cases/{caseId}/lines/{lineId}/hsn', ({ actor, params, body }) => {
    const b = parse(z.object({ hsnCode: z.string().regex(/^\d{4,8}$/), gstRatePercent: z.number().min(0).max(100).optional() }), body);
    return svc.setHsn(params.caseId, actor, params.lineId, b.hsnCode, b.gstRatePercent);
  });
  add('POST', '/cases/{caseId}/lines/{lineId}/hsn/skip', ({ actor, params }) => svc.skipHsn(params.caseId, actor, params.lineId));
  add('POST', '/cases/{caseId}/lines/{lineId}/hsn/find', ({ actor, params }) => svc.findHsn(params.caseId, actor, params.lineId));
  add('POST', '/cases/{caseId}/lines/{lineId}/hsn/accept', ({ actor, params }) => svc.acceptHsnSuggestion(params.caseId, actor, params.lineId));
  add('POST', '/cases/{caseId}/requirement/confirm', ({ actor, params, body }) =>
    svc.confirmRequirement(params.caseId, actor, parse(z.object({ requiredWithinDays: z.number().int().positive().max(365).nullable() }), body).requiredWithinDays));

  // Phase 2
  add('POST', '/cases/{caseId}/dealers/search', ({ actor, params, body }) => {
    const b = parse(z.object({ radiusKm: z.number().positive().max(50) }), body);
    return svc.searchDealers(params.caseId, actor, b.radiusKm);
  });
  add('POST', '/cases/{caseId}/dealers', ({ actor, params, body }) => svc.addDealer(params.caseId, actor, parse(z.object({
    name: z.string().min(1).max(120),
    city: z.string().min(1).max(80),
    stateCode: z.string().regex(/^\d{2}$/).nullable(),
    stateName: z.string().nullable().optional(),
    phoneE164: z.string().regex(/^\+[1-9]\d{7,14}$/).nullable(),
    address: z.string().max(300).nullable(),
    source: z.enum(['openStreetMap', 'buyer', 'directory', 'webSearch']),
    sourceRef: z.string().max(300).nullable(),
    location: z.object({ lat: z.number(), lng: z.number() }).nullable(),
    preferredChannel: z.enum(['whatsapp', 'call']).nullable().optional(),
  }), body)));
  add('POST', '/cases/{caseId}/dealers/search-web', ({ actor, params }) => svc.searchDealersWeb(params.caseId, actor));
  add('POST', '/cases/{caseId}/dealers/whatsapp-check', ({ actor, params }) => svc.checkWhatsApp(params.caseId, actor));
  // AI chat on WhatsApp: buyer starts and stops it per dealer.
  add('POST', '/cases/{caseId}/dealers/{dealerId}/chat', ({ actor, params }) => svc.startChat(params.caseId, actor, params.dealerId));
  add('POST', '/cases/{caseId}/dealers/{dealerId}/chat/stop', ({ actor, params }) => svc.stopChat(params.caseId, actor, params.dealerId));
  add('DELETE', '/cases/{caseId}/dealers/{dealerId}', ({ actor, params }) => svc.removeDealer(params.caseId, actor, params.dealerId));
  add('PUT', '/cases/{caseId}/mandate', ({ actor, params, body }) => svc.setMandate(params.caseId, actor, parse(Mandate, body)));

  // Phase 3
  add('GET', '/cases/{caseId}/outreach/preview', ({ actor, params }) => svc.previewOutreach(params.caseId, actor));
  add('POST', '/cases/{caseId}/outreach/approve', ({ actor, params, body }) =>
    svc.approveOutreach(params.caseId, actor, parse(z.object({ dealerIds: z.array(z.string().min(1)).min(1).max(20) }), body).dealerIds));
  add('POST', '/cases/{caseId}/dealers/{dealerId}/messages', ({ actor, params, body }) => {
    const b = parse(z.object({
      text: z.string().max(8000).nullable(),
      attachment: z.object({ fileBase64: b64, mimeType: z.string(), filename: z.string().min(1).max(200) }).nullable(),
    }), body);
    return svc.ingestDealerMessage(params.caseId, actor, params.dealerId, b.text, b.attachment ? { body: decode(b.attachment.fileBase64), mimeType: b.attachment.mimeType, filename: b.attachment.filename } : undefined);
  });
  add('POST', '/cases/{caseId}/dealers/{dealerId}/followup', ({ actor, params }) => svc.sendFollowup(params.caseId, actor, params.dealerId));

  // Phase 4
  add('POST', '/cases/{caseId}/calls/{quoteCallId}/reread', ({ actor, params }) => svc.rereadCall(params.caseId, actor, params.quoteCallId));
  add('POST', '/cases/{caseId}/dealers/{dealerId}/calls', ({ actor, params, body }) =>
    svc.ingestCallTranscript(params.caseId, actor, params.dealerId, parse(z.object({ transcript: z.string().min(20).max(20000) }), body).transcript));
  // Outbound quote calls (docs/CALLING_SETUP.md)
  const lang = z.enum(['hi', 'mr', 'en']).default('hi');
  const needCalls = (): CallsWiring => { if (!calls) throw new AppError('NOT_CONFIGURED', 'Calling is not configured', 'Set CALLING_PROVIDER (docs/CALLING_SETUP.md)'); return calls; };
  add('POST', '/cases/{caseId}/dealers/{dealerId}/call', ({ actor, params, body }) =>
    needCalls().service.call(params.caseId, actor, params.dealerId, parse(z.object({ language: lang }), body ?? {}).language));
  add('POST', '/quotes/call', ({ actor, body }) => {
    const b = parse(z.object({ procurement_request_id: z.string().min(1), dealer_id: z.string().min(1), language: lang }), body);
    return needCalls().service.call(b.procurement_request_id, actor, b.dealer_id, b.language);
  });
  add('POST', '/quotes/call-bulk', ({ actor, body }) => {
    const b = parse(z.object({ procurement_request_id: z.string().min(1), dealer_ids: z.array(z.string().min(1)).min(1).max(20), language: lang }), body);
    return needCalls().service.callBulk(b.procurement_request_id, actor, b.dealer_ids, b.language);
  });
  add('POST', '/webhooks/omnidimension', ({ query, body }) => needCalls().service.omniWebhook(query.token, body), 'public');
  const twilioReq = async (event: Event, query: Record<string, string | undefined>, body: unknown) => {
    const c = needCalls();
    if (!c.twilio) throw new AppError('NOT_CONFIGURED', 'Twilio is not configured', 'Set TWILIO_ACCOUNT_SID and TWILIO_PHONE_NUMBER');
    const base = (await c.baseUrl()).replace(/\/$/, '');
    const url = `${base}${event.rawPath}${event.rawQueryString ? `?${event.rawQueryString}` : ''}`;
    const params = Object.fromEntries(Object.entries((body ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
    return { provider: c.twilio, req: { url, signature: event.headers?.['x-twilio-signature'], params, query } };
  };
  add('POST', '/webhooks/twilio/twiml', async ({ event, query, body }) => { const t = await twilioReq(event, query, body); return new RawResponse('text/xml', await needCalls().service.twilioTwiml(t.provider, t.req)); }, 'public');
  add('POST', '/webhooks/twilio/gather', async ({ event, query, body }) => { const t = await twilioReq(event, query, body); return new RawResponse('text/xml', await needCalls().service.twilioGather(t.provider, t.req)); }, 'public');
  add('POST', '/webhooks/twilio/status', async ({ event, query, body }) => { const t = await twilioReq(event, query, body); return needCalls().service.twilioStatus(t.provider, t.req); }, 'public'); add('POST', '/cases/{caseId}/dealers/{dealerId}/confirmation', ({ actor, params }) => svc.requestConfirmation(params.caseId, actor, params.dealerId));
  add('GET', '/cases/{caseId}/dealers/{dealerId}/negotiation', ({ actor, params }) => svc.negotiationPlan(params.caseId, actor, params.dealerId));
  add('POST', '/cases/{caseId}/dealers/{dealerId}/counter', ({ actor, params }) => svc.sendCounterOffer(params.caseId, actor, params.dealerId));

  // Phase 5
  add('POST', '/cases/{caseId}/claims/{claimId}/resolve', ({ actor, params }) => svc.resolveClaim(params.caseId, actor, params.claimId));
  add('POST', '/cases/{caseId}/select', ({ actor, params, body }) => svc.selectOffer(params.caseId, actor, parse(z.object({ quoteId: z.string().min(1) }), body).quoteId));
  add('POST', '/cases/{caseId}/approve', ({ actor, params, body }) => svc.approveDeal(params.caseId, actor, parse(z.object({ quoteId: z.string().min(1) }), body).quoteId));
  add('POST', '/cases/{caseId}/agreement', ({ actor, params, body }) => svc.issueAgreement(params.caseId, actor, parse(z.object({ send: z.boolean() }), body).send));
  add('POST', '/cases/{caseId}/payment', ({ actor, params }) => svc.createAdvancePaymentLink(params.caseId, actor));

  // Internal: dealer messages from the WhatsApp gateway (shared secret, no sign-in)
  add('POST', '/internal/whatsapp/inbound', ({ body }) => svc.ingestWhatsApp(parse(GatewayInbound, body)), 'internal');

  // Public (dealer) routes: token in path, no sign-in
  add('GET', '/public/agreements/{token}', ({ params }) => svc.publicAgreement(params.token), 'public');
  add('POST', '/public/agreements/{token}/otp', ({ params }) => svc.requestAcceptanceOtp(params.token), 'public');
  add('POST', '/public/agreements/{token}/accept', ({ params, body, event }) => svc.acceptAgreement(params.token, parse(z.object({ otp: z.string().regex(/^\d{6}$/) }), body).otp, {
    ip: event.requestContext.http.sourceIp, userAgent: event.requestContext.http.userAgent ?? '',
  }), 'public');

  return async function handle(event: Event): Promise<APIGatewayProxyResultV2> {
    const res = await dispatch(event);
    // One line per request (no bodies, no tokens) so failures the buyer saw are visible in CloudWatch.
    const err = res.statusCode >= 400 ? (JSON.parse(res.body ?? '{}') as { error?: { code?: string; message?: string } }).error : undefined;
    console.log(JSON.stringify({ level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info', msg: 'request', method: event.requestContext.http.method, path: event.rawPath.replace(/[A-Za-z0-9_-]{40,}/g, ':token'), status: res.statusCode, code: err?.code, error: err?.message }));
    return res;
  };

  async function dispatch(event: Event): Promise<APIGatewayProxyStructuredResultV2 & { statusCode: number }> {
    const method = event.requestContext.http.method;
    // Served behind CloudFront at /api/* on the web app's domain.
    const path = event.rawPath.replace(/^\/api(?=\/)/, '');
    try {
      const route = routes.find((r) => r.method === method && r.pattern.test(path));
      if (!route) throw new AppError('NOT_FOUND', `No route ${method} ${path}`, 'Check the URL');
      const m = route.pattern.exec(path)!;
      const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      if (route.access === 'internal') await requireSecret(event, internalSecret);
      const actor: Actor = route.access === 'buyer' ? buyerFrom(event) : { kind: 'system', component: route.access };
      const raw = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) : undefined;
      if (raw && raw.length > MAX_BODY_BYTES) throw new AppError('VALIDATION', 'Request body too large', 'Use a smaller file');
      let body: unknown;
      const contentType = (event.headers?.['content-type'] ?? '').toLowerCase();
      if (raw && contentType.startsWith('application/x-www-form-urlencoded')) {body = Object.fromEntries(new URLSearchParams(raw));} else { try { body = raw ? JSON.parse(raw) : undefined; } catch { throw new AppError('VALIDATION', 'Body is not valid JSON', 'Send JSON'); } }
      const query = (event.queryStringParameters ?? {}) as Record<string, string | undefined>;
      const result = await route.handler({ params, body, actor, event, query });
      if (result instanceof RawResponse) return { statusCode: 200, headers: { 'content-type': result.contentType, 'cache-control': 'no-store' }, body: result.body };
      return json(200, result);
    } catch (e) {
      if (e instanceof AppError) return json(e.httpStatus, { error: { code: e.code, message: e.message, action: e.action, details: e.details } });
      if (e instanceof z.ZodError) return json(400, { error: { code: 'VALIDATION', message: 'Invalid data', action: 'Correct the input', details: { issues: e.issues } } });
      if (e instanceof Error && e.name === 'DomainError') {
        const de = e as Error & { code: string; details: unknown };
        return json(422, { error: { code: de.code, message: de.message, action: 'Review the values shown and correct them', details: de.details } });
      }
      console.error(JSON.stringify({ level: 'error', msg: 'unhandled', method, path, error: (e as Error).message, stack: (e as Error).stack }));
      return json(500, { error: { code: 'INTERNAL', message: 'Something went wrong on our side', action: 'Try again; if it repeats, report the time of the error' } });
    }
  }
}
export type ApiHandler = ReturnType<typeof createRouter>;

/** Calling wiring: the service, the Twilio provider (for signature checks), and the public URL (for exact webhook URLs). */
export interface CallsWiring { readonly service: QuoteCallService; readonly twilio: TwilioProvider | null; readonly baseUrl: () => Promise<string> }

async function requireSecret(event: Event, secret: () => Promise<string>): Promise<void> {
  const given = Buffer.from(event.headers?.['x-fmd-gateway-secret'] ?? '');
  const expected = Buffer.from(await secret());
  if (!expected.length || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new AppError('FORBIDDEN', 'Forbidden', 'Internal endpoint');
}

function buyerFrom(event: Event): Actor {
  const sub = event.requestContext.authorizer?.jwt?.claims?.sub;
  if (typeof sub !== 'string' || !sub) throw new AppError('FORBIDDEN', 'Not signed in', 'Sign in again');
  return { kind: 'buyer', userId: sub };
}

function buyerId(actor: Actor): string {
  if (actor.kind !== 'buyer') throw new AppError('FORBIDDEN', 'Not signed in', 'Sign in again');
  return actor.userId;
}

function json(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 & { statusCode: number } {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
    body: JSON.stringify(body),
  };
}
