import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { harness } from './helpers';
import { createRouter } from '../src/api/router';

function event(method: string, path: string, body?: unknown, sub: string | null = 'u1'): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    rawPath: path,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: { http: { method, sourceIp: '1.2.3.4', userAgent: 'jest' }, authorizer: sub ? { jwt: { claims: { sub }, scopes: [] } } : undefined },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}

const profile = { businessName: 'Jadhav Welding Works', stateCode: '27', city: 'Pune', location: null };

describe('HTTP router', () => {
  const h = harness({ 'request extraction': [{ items: [{ itemName: 'door hinge', searchQuery: 'hinge', quote: 'hinges', quantity: null, usage: null }], unclear: [] }] });
  const handle = createRouter(h.svc, h.cases, async () => 'gw-secret');
  const call = async (...a: Parameters<typeof event>) => (await handle(event(...a))) as APIGatewayProxyStructuredResultV2;

  test('opens, lists and views a case for the signed-in buyer only', async () => {
    const opened = await call('POST', '/cases', profile);
    expect(opened.statusCode).toBe(200);
    const caseId = JSON.parse(opened.body!).caseId;
    expect(JSON.parse((await call('GET', '/cases')).body!)).toEqual([{ caseId, openedAt: expect.any(String) }]);
    expect((await call('GET', `/cases/${caseId}`, undefined, 'u2')).statusCode).toBe(404);
    const req = await call('POST', `/cases/${caseId}/request`, { transcript: 'hinges chahiye', language: 'hinglish' });
    expect(JSON.parse(req.body!).lineOrder).toEqual(['L1']);
    expect((await call('GET', `/api/cases/${caseId}`)).statusCode).toBe(200);
    const view = JSON.parse((await call('GET', `/cases/${caseId}`)).body!);
    expect(view.next).toEqual({ kind: 'research', lineId: 'L1', itemName: 'door hinge' });
    const ledger = JSON.parse((await call('GET', `/cases/${caseId}/ledger`)).body!);
    expect(ledger.verification.valid).toBe(true);
    expect((await call('DELETE', `/cases/${caseId}`, {})).statusCode).toBe(400);
    expect((await call('DELETE', `/cases/${caseId}`, { confirm: 'DELETE' }, 'u2')).statusCode).toBe(404);
    const evId = view.state.request.evidenceId;
    const evidence = JSON.parse((await call('GET', `/cases/${caseId}/evidence/${evId}`)).body!);
    expect(evidence.text).toBe('hinges chahiye');
    expect((await call('GET', `/cases/${caseId}/evidence/nope`)).statusCode).toBe(404);

    const erased = await call('DELETE', `/cases/${caseId}`, { confirm: 'DELETE' });
    expect(JSON.parse(erased.body!)).toEqual({ evidenceFilesDeleted: 1 });
    expect((await call('GET', `/cases/${caseId}`)).statusCode).toBe(404);
    expect(JSON.parse((await call('GET', '/cases')).body!)).toEqual([]);
    expect(h.store.objects.size).toBe(0);
  });

  test('rejects unauthenticated, invalid and unknown requests with actionable errors', async () => {
    expect((await call('GET', '/cases', undefined, null)).statusCode).toBe(403);
    const bad = await call('POST', '/cases', { businessName: '', stateCode: 'MH' });
    expect(bad.statusCode).toBe(400);
    expect(JSON.parse(bad.body!).error.details.issues.map((i: { path: string }) => i.path)).toEqual(expect.arrayContaining(['businessName', 'stateCode']));
    expect((await call('POST', '/cases', '{oops')).statusCode).toBe(400);
    expect((await call('GET', '/nowhere')).statusCode).toBe(404);
    expect((await call('GET', '/public/agreements/short')).statusCode).toBe(404);
    const notConfigured = await call('POST', '/speech', { audioBase64: 'AAAA', mimeType: 'audio/webm', languageCode: null });
    expect(notConfigured.statusCode).toBe(503);
    expect(JSON.parse(notConfigured.body!).error.code).toBe('NOT_CONFIGURED');
  });

  test('wrong-state actions return 409 with the next step', async () => {
    const caseId = JSON.parse((await call('POST', '/cases', profile)).body!).caseId;
    const r = await call('POST', `/cases/${caseId}/requirement/confirm`, { requiredWithinDays: null });
    expect(r.statusCode).toBe(409);
    expect(JSON.parse(r.body!).error.action).toMatch(/next step/);
  });
});

describe('WhatsApp gateway inbound route', () => {
  test('needs the shared secret; routes only to the tenant\'s own open case', async () => {
    const h = harness({});
    const handle = createRouter(h.svc, h.cases, async () => 'gw-secret');
    const post = async (secret: string | null, body: unknown) => {
      const e = event('POST', '/api/internal/whatsapp/inbound', body, null);
      (e as { headers: Record<string, string> }).headers = secret ? { 'x-fmd-gateway-secret': secret } : {};
      return (await handle(e)) as APIGatewayProxyStructuredResultV2;
    };
    const msg = { tenantId: 'u1-tenant-0001', fromE164: '+919800000002', waMessageId: 'w1', at: '2025-01-01T00:00:00Z', text: 'Rs 48', attachment: null };
    expect((await post(null, msg)).statusCode).toBe(403);
    expect((await post('wrong-secret', msg)).statusCode).toBe(403);
    expect((await post('gw-secret', { ...msg, fromE164: '98' })).statusCode).toBe(400);
    expect(JSON.parse((await post('gw-secret', msg)).body!)).toEqual({ routed: false });

    await h.repo.putIndex('dealerPhone', '+919800000002', 'case_x', 'dlr_1');
    const opened = await h.cases.open({ kind: 'buyer', userId: 'someone-else' }, profile as never);
    await h.repo.putIndex('dealerPhone', '+919800000002', opened.caseId, 'dlr_1');
    expect(await h.svc.routeInbound('+919800000002', 'u1-tenant-0001')).toBeNull();
    const ingest = jest.spyOn(h.svc, 'ingestDealerMessage').mockResolvedValue({ chats: {} } as never);
    const mine = await h.cases.open({ kind: 'buyer', userId: 'u1-tenant-0001' }, profile as never);
    await h.repo.putIndex('dealerPhone', '+919800000002', mine.caseId, 'dlr_9');
    const r = await post('gw-secret', { ...msg, attachment: { fileBase64: 'JVBERg==', mimeType: 'application/pdf', filename: 'q.pdf' } });
    expect(JSON.parse(r.body!)).toEqual({ routed: true, caseId: mine.caseId });
    expect(ingest).toHaveBeenCalledWith(mine.caseId, { kind: 'system', component: 'whatsapp-gateway' }, 'dlr_9', 'Rs 48', { body: new Uint8Array(Buffer.from('%PDF')), mimeType: 'application/pdf', filename: 'q.pdf' });
  });
});