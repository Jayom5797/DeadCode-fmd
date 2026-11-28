import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { harness } from './helpers';
import { createInboundHandler } from '../src/api/inbound';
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
  const handle = createRouter(h.svc, h.cases);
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
    const evId = view.state.request.evidenceId;
    const evidence = JSON.parse((await call('GET', `/cases/${caseId}/evidence/${evId}`)).body!);
    expect(evidence.text).toBe('hinges chahiye');
    expect((await call('GET', `/cases/${caseId}/evidence/nope`)).statusCode).toBe(404);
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

describe('inbound WhatsApp handler', () => {
  test('ignores unknown numbers and status updates', async () => {
    const h = harness({});
    const handler = createInboundHandler(h.svc);
    const msg = (entry: unknown) => ({ Records: [{ Sns: { Message: JSON.stringify({ whatsAppWebhookEntry: JSON.stringify(entry), messageId: 'm', message_timestamp: 't' }) } }] });
    await expect(handler(msg({ changes: [{ value: { messages: [{ from: '919999999999', id: 'w', timestamp: '1', type: 'text', text: { body: 'hi' } }] } }] }) as never)).resolves.toBeUndefined();
    await expect(handler(msg({ changes: [{ value: { statuses: [] } }] }) as never)).resolves.toBeUndefined();
  });
});
