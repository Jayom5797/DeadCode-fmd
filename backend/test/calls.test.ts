import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import twilio from 'twilio';
import { FakeSearch, harness } from './helpers';
import { CallBrief, OmniDimensionProvider, TwilioProvider, twilioCallTwiml, twilioQuestion } from '../src/adapters/calling';
import { createRouter } from '../src/api/router';
import { reportedFrom } from '../src/app/calls';
import { loadConfig, parseOmniAccounts } from '../src/config';
import { Actor, BuyerProfile } from '../src/session/events';

const buyer: Actor = { kind: 'buyer', userId: 'u1' };
const profile: BuyerProfile = { businessName: 'Jadhav Welding Works', stateCode: '27', city: 'Pune', location: null };
const brief: CallBrief = {
  caseId: 'case_1',
  quoteCallId: 'call_1',
  toE164: '+919800000002',
  dealerName: 'Naroda',
  buyerName: 'Jadhav',
  language: 'hi',
  disclosure: 'AI calling',
  itemName: 'door hinge',
  quantity: '300 pcs door hinge',
  specifications: 'door hinge: Size 100 mm',
  deliveryLocation: 'Bhosari, Pune',
};
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('OmniDimension provider', () => {
  const acc = (name: string) => ({ name, apiKey: async () => `key-${name}`, agentId: 11, fromNumberId: null });

  test('dispatches with agent, context, metadata, languages and a per-call webhook; no buyer prices', async () => {
    const f = jest.fn().mockResolvedValue(res(200, { success: true, status: 'dispatched', requestId: 3166940 }));
    const p = new OmniDimensionProvider([{ ...acc('a1'), fromNumberId: 23 }], async () => 'https://app/api/webhooks/omnidimension?token=t', f);
    expect(await p.dispatch(brief)).toEqual({ provider: 'omnidimension', externalCallId: '3166940', account: 'a1' });
    expect(f.mock.calls[0][0]).toBe('https://omnidim.io/api/v1/calls/dispatch');
    expect(f.mock.calls[0][1].headers.authorization).toBe('Bearer key-a1');
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body).toMatchObject({
      agent_id: 11,
      to_number: '+919800000002',
      from_number_id: 23,
      call_context: { dealer_name: 'Naroda', item_name: 'door hinge', quantity: '300 pcs door hinge', specifications: 'door hinge: Size 100 mm', delivery_location: 'Bhosari, Pune' },
      metadata: { case_id: 'case_1', quote_call_id: 'call_1', account: 'a1' },
      __languages: ['Hindi', 'Marathi', 'English'],
      __post_call_actions: { webhook: { enabled: true, url: 'https://app/api/webhooks/omnidimension?token=t', include: ['summary', 'extracted_variables', 'fullConversation'] } },
    });
    expect(body.__post_call_actions.webhook.extracted_variables.map((v: { key: string }) => v.key)).toEqual(expect.arrayContaining(['is_available', 'unit_price', 'first_price', 'moq', 'delivery_days', 'dispatch_from']));
    expect(JSON.stringify(body)).not.toMatch(/walk|target/i);
  });

  test('omits from_number_id to use the default number', async () => {
    const f = jest.fn().mockResolvedValue(res(200, { requestId: 1 }));
    await new OmniDimensionProvider([acc('a1')], async () => 'u', f).dispatch(brief);
    expect(JSON.parse(f.mock.calls[0][1].body)).not.toHaveProperty('from_number_id');
  });

  test('round robin across accounts, skipping one that hit its limit', async () => {
    const f = jest.fn(async (_url: string, init: RequestInit) => {
      const key = (init.headers as Record<string, string>).authorization;
      if (key === 'Bearer key-a2') return res(429, { error: 'Call limit exceeded' });
      if (key === 'Bearer key-a3') return res(400, { error: 'Insufficient credit balance' });
      return res(200, { requestId: key.slice(-2) });
    });
    const p = new OmniDimensionProvider([acc('a1'), acc('a2'), acc('a3')], async () => 'u', f as never);
    expect((await p.dispatch(brief)).account).toBe('a1');
    expect((await p.dispatch(brief)).account).toBe('a1');
    expect((await p.dispatch(brief)).account).toBe('a1');
    expect(f.mock.calls.map((c) => (c[1].headers as Record<string, string>).authorization)).toEqual([
      'Bearer key-a1', 'Bearer key-a2', 'Bearer key-a3', 'Bearer key-a1', 'Bearer key-a3', 'Bearer key-a1',
    ]);
    const allLimited = new OmniDimensionProvider([acc('a2'), acc('a3')], async () => 'u', f as never);
    await expect(allLimited.dispatch(brief)).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
  });

  test('clear errors: not configured, bad key, bad number, outage, odd reply', async () => {
    await expect(new OmniDimensionProvider([], async () => 'u').dispatch(brief)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    const one = (r: Response | Error) => new OmniDimensionProvider([acc('a1')], async () => 'u', jest.fn()[r instanceof Error ? 'mockRejectedValue' : 'mockResolvedValue'](r));
    await expect(one(res(401, {})).dispatch(brief)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(one(res(400, { error: 'invalid to_number' })).dispatch(brief)).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(one(res(503, {})).dispatch(brief)).rejects.toMatchObject({ code: 'EXTERNAL_API' });
    await expect(one(new Error('ECONNRESET')).dispatch(brief)).rejects.toThrow(/unreachable/);
    await expect(one(res(200, { nope: 1 })).dispatch(brief)).rejects.toThrow(/unexpected shape/);
  });
});

describe('Twilio provider', () => {
  const settings = { accountSid: `AC${'0'.repeat(32)}`, fromNumber: '+15005550006', authToken: async () => 'tok', baseUrl: async () => 'https://app.example.in' };

  test('creates a recorded call with TwiML, status and recording callbacks', async () => {
    const create = jest.fn().mockResolvedValue({ sid: 'CA123' });
    const p = new TwilioProvider(settings, () => ({ calls: { create } }) as never);
    expect(await p.dispatch(brief)).toEqual({ provider: 'twilio', externalCallId: 'CA123', account: null });
    expect(create.mock.calls[0][0]).toMatchObject({
      to: '+919800000002',
      from: '+15005550006',
      url: 'https://app.example.in/api/webhooks/twilio/twiml?ref=case_1.call_1.hi',
      statusCallback: 'https://app.example.in/api/webhooks/twilio/status?ref=case_1.call_1.hi',
      record: true,
      statusCallbackMethod: 'POST',
    });
  });

  test('maps trial and number errors to actionable messages', async () => {
    const fail = (err: object) => new TwilioProvider(settings, () => ({ calls: { create: jest.fn().mockRejectedValue(Object.assign(new Error('x'), err)) } }) as never);
    await expect(fail({ code: 21219 }).dispatch(brief)).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/verified numbers/) });
    await expect(fail({ code: 21211 }).dispatch(brief)).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(fail({ status: 401 }).dispatch(brief)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(fail({ code: 20500 }).dispatch(brief)).rejects.toMatchObject({ code: 'EXTERNAL_API' });
    await expect(new TwilioProvider({ ...settings, accountSid: undefined }).dispatch(brief)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });

  test('validates webhook signatures with the auth token', async () => {
    const p = new TwilioProvider(settings);
    const url = 'https://app.example.in/api/webhooks/twilio/status?ref=a.b.hi';
    const params = { CallSid: 'CA1', CallStatus: 'ringing' };
    const sig = twilio.getExpectedTwilioSignature('tok', url, params);
    expect(await p.verify(sig, url, params)).toBe(true);
    expect(await p.verify(sig, url, { ...params, CallStatus: 'completed' })).toBe(false);
    expect(await p.verify(undefined, url, params)).toBe(false);
  });

  test('TwiML speaks the disclosure, then gathers speech in Hindi', () => {
    const xml = twilioCallTwiml('AI calling', twilioQuestion(brief), 'hi', 'https://app/g?ref=x');
    expect(xml).toMatch(/<Say[^>]*language="hi-IN"[^>]*>AI calling<\/Say>/);
    expect(xml).toMatch(/<Gather[^>]*input="speech"[^>]*language="hi-IN"/);
    expect(xml).toMatch(/action="https:\/\/app\/g\?ref=x"/);
    expect(xml).toMatch(/<Hangup\/>/);
  });
});

describe('reported values from the call agent', () => {
  const transcript = 'Agent: rate? Dealer: 48 rupees per piece, minimum 200 piece, 5 din mein delivery.';
  test('keeps numbers that appear in the transcript; drops invented ones', () => {
    expect(reportedFrom({ is_available: 'yes', unit_price: '48', moq: '200 pieces', delivery_days: '5', gst: '' }, transcript)).toEqual({
      isAvailable: true, unitPricePaise: 4800, moq: 200, deliveryDays: 5, raw: { is_available: 'yes', unit_price: '48', moq: '200 pieces', delivery_days: '5' },
    });
    expect(reportedFrom({ unit_price: '45', delivery_days: '3 to 5' }, transcript)).toMatchObject({ unitPricePaise: null, deliveryDays: null });
    expect(reportedFrom({ is_available: 'nahi' }, transcript)?.isAvailable).toBe(false);
    expect(reportedFrom({}, transcript)).toBeNull();
    expect(reportedFrom(undefined, transcript)).toBeNull();
  });
});

function scripted() {
  return {
    'request extraction': [{ items: [{ itemName: 'door hinge', searchQuery: 'hinge', quote: 'hinges', usage: null }], unclear: [] }],
    'spec research': [{ specs: [{ key: 'size', label: 'Size', whyItMatters: 'fit', options: ['100 mm'], sourceUrl: 'https://g.example/h', evidence: 'sizes of 100 mm' }], hsn: { code: '8302', sourceUrl: 'https://g.example/h', evidence: 'HSN code 8302' } }],
    'call extraction': [{
      isQuote: true,
      lines: [{ lineId: 'L1', unitPriceRupees: 48, priceQuote: '48 rupees per piece', offeredSpecs: [] }],
      priceBasis: null,
      freight: null,
      deliveryDays: { value: 5, quote: '5 din mein delivery' },
      payment: null,
      upiId: null,
      gstin: null,
    }],
  };
}

async function readyCase(h: ReturnType<typeof harness>, allowCalls = true): Promise<{ caseId: string; dealerId: string }> {
  const { svc } = h;
  const caseId = (await svc.open(buyer, profile)).caseId;
  await svc.captureRequest(caseId, buyer, 'Mujhe 300 hinges chahiye', 'hinglish');
  await svc.researchLine(caseId, buyer, 'L1');
  await svc.answerSpec(caseId, buyer, 'L1', 'size', '100 mm');
  await svc.confirmRequirement(caseId, buyer, null);
  const s = await svc.addDealer(caseId, buyer, { name: 'Naroda Metal Fittings', city: 'Ahmedabad', stateCode: '24', phoneE164: '+919800000002', address: null, source: 'buyer', sourceRef: null, location: null });
  await svc.setMandate(caseId, buyer, { lines: { L1: { targetPaise: 4500, walkAwayPaise: 5200 } }, maxDeliveryDays: null, allowCalls, freightRatePaisePerKm: null });
  return { caseId, dealerId: Object.keys(s.dealers)[0] };
}

const search = () => new FakeSearch({ hinge: [{ url: 'https://g.example/h', title: 'Hinges', content: 'Hinges come in sizes of 100 mm. HSN code 8302 applies.' }] });

describe('quote call flow', () => {
  test('mandate must allow calls', async () => {
    const h = harness(scripted(), { search: search() });
    const { caseId, dealerId } = await readyCase(h, false);
    await expect(h.calls.call(caseId, buyer, dealerId, 'hi')).rejects.toThrow(/Calls are not allowed/);
  });

  test('call → webhook → grounded unconfirmed quote, claims and reported values; duplicate webhook ignored', async () => {
    const h = harness(scripted(), { search: search() });
    const { caseId, dealerId } = await readyCase(h);
    h.provider.dispatch.mockResolvedValueOnce({ provider: 'omnidimension', externalCallId: '3166940', account: 'acc1' });
    const v = await h.calls.call(caseId, buyer, dealerId, 'hi');
    expect(v).toMatchObject({ procurement_request_id: caseId, dealer_id: dealerId, dealer_phone: '+919800000002', provider: 'omnidimension', account: 'acc1', external_call_id: '3166940', call_status: 'queued', currency: 'INR' });
    const sent = h.provider.dispatch.mock.calls[0][0];
    expect(sent.disclosure).toMatch(/AI/);
    expect(sent.quantity).toBe('300 pcs door hinge');

    const token = await h.calls.omniWebhookToken();
    const payload = {
      call_id: 7651752,
      call_request_id: 3166940,
      call_status: 'completed',
      recording_url: 'https://backend.omnidim.io/rec/1',
      hangup_reason: false,
      metadata: { case_id: caseId, quote_call_id: v.id },
      call_report: {
        full_conversation: 'Agent: Namaste, AI calling for Jadhav. Rate for 300 hinges? Dealer: 48 rupees per piece, minimum 200 piece, 5 din mein delivery.',
        extracted_variables: { is_available: 'yes', unit_price: '48', moq: '200', delivery_days: '5' },
      },
    };
    await expect(h.calls.omniWebhook('wrong', payload)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await h.calls.omniWebhook(token, payload)).toEqual({ ok: true });
    expect(await h.calls.omniWebhook(token, payload)).toEqual({ ok: true, ignored: 'duplicate' });

    const s = (await h.svc.view(caseId, buyer)).state;
    const call = s.calls[v.id];
    expect(call).toMatchObject({ status: 'completed', recordingUrl: 'https://backend.omnidim.io/rec/1', reported: { isAvailable: true, unitPricePaise: 4800, moq: 200, deliveryDays: 5 } });
    expect(s.evidence[call.transcriptEvidenceId!].kind).toBe('callTranscript');
    expect(s.evidence[call.payloadEvidenceIds[0]].kind).toBe('providerPayload');
    expect(s.claims.map((c) => c.field)).toEqual(['unitPrice', 'deliveryDays']);
    expect(s.followups[dealerId]).toEqual(expect.arrayContaining(['payment terms']));
    expect(await h.calls.omniWebhook(token, { ...payload, call_id: 1, metadata: { case_id: 'nope', quote_call_id: 'x' } })).toEqual({ ok: true, ignored: 'unknown call' });
    await expect(h.calls.omniWebhook(token, { bad: true })).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  test('no-answer is recorded with its reason; dispatch failures are recorded, not hidden', async () => {
    const h = harness(scripted(), { search: search() });
    const { caseId, dealerId } = await readyCase(h);
    const failed = await h.calls.call(caseId, buyer, dealerId, 'hi');
    expect(failed).toMatchObject({ call_status: 'failed', reason: expect.stringMatching(/not configured/) });
    h.provider.dispatch.mockResolvedValueOnce({ provider: 'omnidimension', externalCallId: '42', account: 'acc1' });
    const v = await h.calls.call(caseId, buyer, dealerId, 'mr');
    await h.calls.omniWebhook(await h.calls.omniWebhookToken(), { call_id: 9, call_request_id: 42, call_status: 'no-answer', recording_url: false, hangup_reason: false, metadata: null, call_report: { interactions: [] } });
    const s = (await h.svc.view(caseId, buyer)).state;
    expect(s.calls[v.id]).toMatchObject({ status: 'no_answer', reason: 'no-answer', recordingUrl: null });
  });

  test('bulk calls are staggered and report each result', async () => {
    const h = harness(scripted(), { search: search() });
    const { caseId, dealerId } = await readyCase(h);
    const s = await h.svc.addDealer(caseId, buyer, { name: 'Shree Ganesh', city: 'Pune', stateCode: '27', phoneE164: '+919800000001', address: null, source: 'buyer', sourceRef: null, location: null });
    const second = Object.keys(s.dealers).find((d) => d !== dealerId)!;
    h.provider.dispatch.mockResolvedValueOnce({ provider: 'omnidimension', externalCallId: '1', account: 'acc1' });
    const r = await h.calls.callBulk(caseId, buyer, [dealerId, second, 'dlr_missing'], 'hi');
    expect(r.initiated).toBe(1);
    expect(r.failed).toBe(2);
    expect(r.calls[2]).toEqual({ dealer_id: 'dlr_missing', error: expect.stringMatching(/Unknown dealer/) });
    await expect(h.calls.callBulk(caseId, buyer, [], 'hi')).rejects.toMatchObject({ code: 'VALIDATION' });
  });

  test('Twilio: signed TwiML, spoken answer becomes the transcript, status and recording update', async () => {
    const h = harness(scripted(), { search: search() });
    const { caseId, dealerId } = await readyCase(h);
    h.provider.dispatch.mockResolvedValueOnce({ provider: 'twilio', externalCallId: 'CA1', account: null });
    const v = await h.calls.call(caseId, buyer, dealerId, 'hi');
    const tw = new TwilioProvider({ accountSid: `AC${'0'.repeat(32)}`, fromNumber: '+15005550006', authToken: async () => 'tok', baseUrl: async () => 'https://app.example.in' });
    const ref = `${caseId}.${v.id}.hi`;
    const signed = (path: string, params: Record<string, string>) => {
      const url = `https://app.example.in${path}?ref=${ref}`;
      return { url, params, query: { ref }, signature: twilio.getExpectedTwilioSignature('tok', url, params) };
    };
    await expect(h.calls.twilioTwiml(tw, { ...signed('/api/webhooks/twilio/twiml', {}), signature: 'forged' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await h.calls.twilioTwiml(tw, signed('/api/webhooks/twilio/twiml', { CallSid: 'CA1' }))).toMatch(/<Gather[^>]*action="https:\/\/app.example.in\/api\/webhooks\/twilio\/gather\?ref=/);
    expect(await h.calls.twilioGather(tw, signed('/api/webhooks/twilio/gather', { CallSid: 'CA1', SpeechResult: '48 rupees per piece, minimum 200 piece, 5 din mein delivery' }))).toMatch(/<Hangup\/>/);
    await h.calls.twilioStatus(tw, signed('/api/webhooks/twilio/status', { CallSid: 'CA1', CallStatus: 'completed', RecordingUrl: 'https://api.twilio.com/rec/RE1' }));
    const s = (await h.svc.view(caseId, buyer)).state;
    expect(s.calls[v.id]).toMatchObject({ status: 'completed', recordingUrl: 'https://api.twilio.com/rec/RE1.mp3' });
    expect(s.quotes.some((q) => q.source === 'callTranscript' && q.confirmation === 'unconfirmed') || s.followups[dealerId]).toBeTruthy();
    expect(s.claims.some((c) => c.field === 'unitPrice')).toBe(true);
  });
});

describe('calling routes', () => {
  type EventOpts = { sub?: string | null; headers?: Record<string, string>; query?: Record<string, string>; raw?: string };
  function event(method: string, path: string, body?: unknown, opts: EventOpts = {}): APIGatewayProxyEventV2WithJWTAuthorizer {
    const sub = opts.sub === undefined ? 'u1' : opts.sub;
    return {
      rawPath: path,
      rawQueryString: new URLSearchParams(opts.query ?? {}).toString(),
      queryStringParameters: opts.query,
      headers: opts.headers ?? {},
      body: opts.raw ?? (body === undefined ? undefined : JSON.stringify(body)),
      isBase64Encoded: false,
      requestContext: { http: { method, sourceIp: '1.2.3.4', userAgent: 'jest' }, authorizer: sub ? { jwt: { claims: { sub }, scopes: [] } } : undefined },
    } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
  }

  test('quote call endpoints, OmniDimension webhook token, Twilio form posts with signature', async () => {
    const h = harness(scripted(), { search: search() });
    const { caseId, dealerId } = await readyCase(h);
    const tw = new TwilioProvider({ accountSid: `AC${'0'.repeat(32)}`, fromNumber: '+15005550006', authToken: async () => 'tok', baseUrl: async () => 'https://app.example.in' });
    const handle = createRouter(h.svc, h.cases, async () => 'gw-secret', { service: h.calls, twilio: tw, baseUrl: async () => 'https://app.example.in' });
    const call = async (...a: Parameters<typeof event>) => (await handle(event(...a))) as APIGatewayProxyStructuredResultV2;

    h.provider.dispatch.mockResolvedValueOnce({ provider: 'twilio', externalCallId: 'CA9', account: null });
    const one = await call('POST', '/api/quotes/call', { procurement_request_id: caseId, dealer_id: dealerId });
    expect(one.statusCode).toBe(200);
    const view = JSON.parse(one.body!);
    expect(view).toMatchObject({ call_status: 'queued', external_call_id: 'CA9' });
    expect((await call('POST', '/api/quotes/call', { dealer_id: dealerId })).statusCode).toBe(400);
    const bulk = JSON.parse((await call('POST', '/api/quotes/call-bulk', { procurement_request_id: caseId, dealer_ids: [dealerId] })).body!);
    expect(bulk).toMatchObject({ initiated: 0, failed: 1 });

    expect((await call('POST', '/api/webhooks/omnidimension', { call_id: 1 }, { sub: null, query: { token: 'nope' } })).statusCode).toBe(403);
    const ok = await call('POST', '/api/webhooks/omnidimension', { call_id: 1, call_status: 'completed', metadata: null }, { sub: null, query: { token: await h.calls.omniWebhookToken() } });
    expect(JSON.parse(ok.body!)).toEqual({ ok: true, ignored: 'unknown call' });

    const ref = `${caseId}.${view.id}.hi`;
    const params = { CallSid: 'CA9', From: '+15005550006' };
    const url = `https://app.example.in/api/webhooks/twilio/twiml?ref=${encodeURIComponent(ref)}`;
    const twiml = await call('POST', '/api/webhooks/twilio/twiml', undefined, {
      sub: null,
      query: { ref },
      raw: new URLSearchParams(params).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', 'x-twilio-signature': twilio.getExpectedTwilioSignature('tok', url, params) },
    });
    expect(twiml.statusCode).toBe(200);
    expect(twiml.headers!['content-type']).toBe('text/xml');
    expect(twiml.body).toMatch(/^<\?xml/);
    const forged = await call('POST', '/api/webhooks/twilio/twiml', undefined, { sub: null, query: { ref }, raw: 'CallSid=CA9', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': 'x' } });
    expect(forged.statusCode).toBe(403);
  });

  test('calling disabled returns NOT_CONFIGURED, not a crash', async () => {
    const h = harness({});
    const handle = createRouter(h.svc, h.cases, async () => 'gw-secret');
    const r = (await handle(event('POST', '/api/quotes/call', { procurement_request_id: 'c', dealer_id: 'd' }))) as APIGatewayProxyStructuredResultV2;
    expect(r.statusCode).toBe(503);
  });

  test('OmniDimension accounts list is validated with readable errors', () => {
    expect(parseOmniAccounts('[{"name":"acc1","keyParam":"/findmydeal/dev/omnidim-key-1","agentId":5}]')).toEqual([{ name: 'acc1', keyParam: '/findmydeal/dev/omnidim-key-1', agentId: 5, fromNumberId: null }]);
    expect(() => parseOmniAccounts('[{"name":"acc1"}]')).toThrow(/invalid/);
    expect(() => parseOmniAccounts('not json')).toThrow(/not valid JSON/);
    const env = { AWS_REGION: 'ap-south-1', TABLE_NAME: 't', EVIDENCE_BUCKET: 'e', UPLOADS_BUCKET: 'u', APP_BASE_URL: 'https://app.example', BEDROCK_MODEL_ID: 'm', BEDROCK_VISION_MODEL_ID: 'v', LLM_TOKEN_BUDGET_PER_CASE: '1000' };
    expect(loadConfig({ ...env, CALLING_PROVIDER: 'twilio' }).CALLING_PROVIDER).toBe('twilio');
    expect(loadConfig(env).CALLING_PROVIDER).toBe('omnidimension');
  });

  test('accounts can be loaded lazily (added in SSM without a deploy)', async () => {
    const f = jest.fn().mockResolvedValue(new Response(JSON.stringify({ requestId: 7 }), { status: 200 }));
    let list = [] as { name: string; apiKey: () => Promise<string>; agentId: number; fromNumberId: number | null }[];
    const p = new OmniDimensionProvider(async () => list, async () => 'u', f);
    await expect(p.dispatch(brief)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    list = [{ name: 'acc9', apiKey: async () => 'k', agentId: 1, fromNumberId: null }];
    expect((await p.dispatch(brief)).account).toBe('acc9');
  });
});

