import { z } from 'zod';
import { fetchJson } from '../src/adapters/http';
import { GoogleMaps, stateCodeFor, toE164 } from '../src/adapters/maps';
import { SecretReader } from '../src/adapters/secrets';
import { SarvamSpeechToText } from '../src/adapters/speech';
import { MemoryEvidenceStore } from '../src/adapters/storage';
import { UnconfiguredTelephony } from '../src/adapters/telephony';
import { TavilySearch } from '../src/adapters/webSearch';
import { GatewayMessenger, UnconfiguredMessenger } from '../src/adapters/whatsapp';
import { loadConfig } from '../src/config';
import { AppError } from '../src/errors';

const ok = (body: unknown, status = 200) => jest.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
const key = async () => 'k';

describe('http', () => {
  const S = z.object({ a: z.number() });
  test('validates responses and reports failures explicitly', async () => {
    expect(await fetchJson('Svc', 'https://x', {}, S, ok({ a: 1 }))).toEqual({ a: 1 });
    await expect(fetchJson('Svc', 'https://x', {}, S, ok({ a: 'no' }))).rejects.toMatchObject({ code: 'EXTERNAL_API', message: 'Svc response had an unexpected shape' });
    await expect(fetchJson('Svc', 'https://x', {}, S, ok({}, 403))).rejects.toMatchObject({ action: 'Check the Svc API key' });
    await expect(fetchJson('Svc', 'https://x', {}, S, jest.fn().mockResolvedValue(new Response('<html>', { status: 200 })))).rejects.toThrow(/non-JSON/);
    await expect(fetchJson('Svc', 'https://x', {}, S, jest.fn().mockRejectedValue(new Error('DNS')))).rejects.toThrow(/could not be reached/);
  });
});

describe('Tavily', () => {
  test('sends bearer key and keeps https results only', async () => {
    const f = ok({ results: [{ url: 'https://a', title: 't', content: 'c' }, { url: 'http://b', title: 't', content: 'c' }] });
    const r = await new TavilySearch(key, f).search('hinge', 5);
    expect(r).toEqual([{ url: 'https://a', title: 't', content: 'c' }]);
    expect(f.mock.calls[0][1].headers.authorization).toBe('Bearer k');
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ query: 'hinge', max_results: 5 });
  });
});

describe('Google Maps', () => {
  test('maps Places results and caps radius', async () => {
    const f = ok({ places: [{ id: 'p', displayName: { text: 'Shop' }, formattedAddress: 'Pune', internationalPhoneNumber: '+91 98220 12345', location: { latitude: 1, longitude: 2 }, addressComponents: [{ longText: 'Pune', types: ['locality'] }, { longText: 'Maharashtra', types: ['administrative_area_level_1'] }] }, { id: 'q' }] });
    const r = await new GoogleMaps(key, f).searchDealers('hinge dealer', { lat: 1, lng: 2 }, 900_000);
    expect(r[0]).toEqual({ placeId: 'p', name: 'Shop', address: 'Pune', phoneE164: '+919822012345', city: 'Pune', stateName: 'Maharashtra', location: { lat: 1, lng: 2 }, mapsUri: null });
    expect(r[1]).toMatchObject({ name: 'Unnamed place', phoneE164: null, city: null });
    expect(JSON.parse(f.mock.calls[0][1].body).locationBias.circle.radius).toBe(50_000);
    expect(f.mock.calls[0][1].headers['X-Goog-FieldMask']).toMatch(/internationalPhoneNumber/);
  });
  test('road distance', async () => {
    expect(await new GoogleMaps(key, ok({ routes: [{ distanceMeters: 1234 }] })).roadDistanceMeters({ lat: 1, lng: 2 }, { lat: 3, lng: 4 })).toBe(1234);
    await expect(new GoogleMaps(key, ok({})).roadDistanceMeters({ lat: 1, lng: 2 }, { lat: 3, lng: 4 })).rejects.toThrow(/No road route/);
  });
  test('phone and state helpers', () => {
    expect(toE164('098220 12345')).toBe('+919822012345');
    expect(toE164('+44 20 7946 0958')).toBe('+442079460958');
    expect(toE164('12345')).toBeNull();
    expect(stateCodeFor(' Maharashtra ')).toBe('27');
    expect(stateCodeFor('Atlantis')).toBeNull();
    expect(stateCodeFor(null)).toBeNull();
  });
});

describe('Sarvam speech', () => {
  test('sends codemix request and returns transcript', async () => {
    const f = ok({ transcript: ' mujhe 100 hinges chahiye ', language_code: 'hi-IN' });
    const r = await new SarvamSpeechToText(key, f).transcribe(new Uint8Array([1, 2]), 'audio/webm', null);
    expect(r).toEqual({ text: 'mujhe 100 hinges chahiye', languageCode: 'hi-IN', provider: 'sarvam:saaras:v4:codemix' });
    const form = f.mock.calls[0][1].body as FormData;
    expect(form.get('mode')).toBe('codemix');
    expect(form.get('language_code')).toBe('unknown');
  });
  test('reports availability from the key', async () => {
    expect(await new SarvamSpeechToText(key).available()).toBe(true);
    expect(await new SarvamSpeechToText(async () => { throw new AppError('NOT_CONFIGURED', 'x', 'y'); }).available()).toBe(false);
    await expect(new SarvamSpeechToText(async () => { throw new Error('ssm down'); }).available()).rejects.toThrow('ssm down');
  });
  test('errors', async () => {
    const s = new SarvamSpeechToText(key, ok({ transcript: '  ' }));
    await expect(s.transcribe(new Uint8Array(), 'audio/webm', null)).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.transcribe(new Uint8Array([1]), 'audio/webm', 'hi-IN')).rejects.toThrow(/No speech/);
    await expect(new SarvamSpeechToText(key, ok({}, 500)).transcribe(new Uint8Array([1]), 'audio/webm', null)).rejects.toThrow(/HTTP 500/);
    await expect(new SarvamSpeechToText(key, ok({ x: 1 })).transcribe(new Uint8Array([1]), 'audio/webm', null)).rejects.toThrow(/unexpected shape/);
    await expect(new SarvamSpeechToText(key, jest.fn().mockRejectedValue(new Error('x'))).transcribe(new Uint8Array([1]), 'audio/webm', null)).rejects.toThrow(/unreachable/);
  });
});

describe('WhatsApp gateway messenger', () => {
  const settings = { baseUrl: async () => 'https://app.example/', secret: async () => 's3cret' };
  test('posts text to the gateway with the shared secret', async () => {
    const f = ok({ messageId: 'WAMSG1' });
    expect(await new GatewayMessenger(settings, f).sendText('tenant-1234', '+919800000001', 'hi')).toBe('WAMSG1');
    expect(f.mock.calls[0][0]).toBe('https://app.example/wa/internal/send');
    expect(f.mock.calls[0][1].headers['x-fmd-gateway-secret']).toBe('s3cret');
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ tenantId: 'tenant-1234', toE164: '+919800000001', content: { kind: 'text', text: 'hi' } });
  });
  test('maps gateway errors to app errors the buyer can act on', async () => {
    const err = (code: string, status: number) => ok({ error: { code, message: `${code} msg`, action: 'do x' } }, status);
    await expect(new GatewayMessenger(settings, err('NOT_LINKED', 409)).sendText('t', '+91', 'x')).rejects.toMatchObject({ code: 'NOT_CONFIGURED', action: 'do x' });
    await expect(new GatewayMessenger(settings, err('NOT_ON_WHATSAPP', 422)).sendText('t', '+91', 'x')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(new GatewayMessenger(settings, err('LIMIT_EXCEEDED', 429)).sendText('t', '+91', 'x')).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
    await expect(new GatewayMessenger(settings, err('WHATSAPP_ERROR', 502)).sendText('t', '+91', 'x')).rejects.toMatchObject({ code: 'EXTERNAL_API' });
    await expect(new GatewayMessenger(settings, jest.fn().mockResolvedValue(new Response('<html>', { status: 504 }))).sendText('t', '+91', 'x')).rejects.toThrow(/HTTP 504/);
    await expect(new GatewayMessenger(settings, ok({ nope: 1 })).sendText('t', '+91', 'x')).rejects.toThrow(/unexpected shape/);
    await expect(new GatewayMessenger(settings, jest.fn().mockRejectedValue(new Error('down'))).sendText('t', '+91', 'x')).rejects.toThrow(/unreachable/);
    await expect(new UnconfiguredMessenger().sendText()).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });
});

describe('secrets, telephony, config, evidence store', () => {
  test('secret reader caches, and reports missing setup', async () => {
    const send = jest.fn().mockResolvedValue({ Parameter: { Value: 'v' } });
    const r = new SecretReader({ send } as never);
    expect(await r.get('X', 'SSM_X', '/p')).toBe('v');
    expect(await r.get('X', 'SSM_X', '/p')).toBe('v');
    expect(send).toHaveBeenCalledTimes(1);
    await expect(r.get('X', 'SSM_X', undefined)).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    const nf = new SecretReader({ send: jest.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'ParameterNotFound' })) } as never);
    await expect(nf.get('X', 'SSM_X', '/p')).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    const denied = new SecretReader({ send: jest.fn().mockRejectedValue(new Error('AccessDenied')) } as never);
    await expect(denied.get('X', 'SSM_X', '/p')).rejects.toMatchObject({ code: 'EXTERNAL_API' });
    const empty = new SecretReader({ send: jest.fn().mockResolvedValue({ Parameter: {} }) } as never);
    await expect(empty.get('X', 'SSM_X', '/p')).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });
  test('telephony is explicitly unconfigured', async () => {
    await expect(new UnconfiguredTelephony().startCall()).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
  });
  test('config validates required settings', () => {
    const env = { AWS_REGION: 'ap-south-1', TABLE_NAME: 't', EVIDENCE_BUCKET: 'e', UPLOADS_BUCKET: 'u', APP_BASE_URL: 'https://app.example', BEDROCK_MODEL_ID: 'm', BEDROCK_VISION_MODEL_ID: 'v', LLM_TOKEN_BUDGET_PER_CASE: '200000' };
    expect(loadConfig(env).LLM_TOKEN_BUDGET_PER_CASE).toBe(200000);
    expect(() => loadConfig({ ...env, APP_BASE_URL: 'nope' })).toThrow(/APP_BASE_URL/);
    expect(() => loadConfig({ ...env, SSM_APP_BASE_URL: '/x' })).toThrow(/exactly one/);
    expect(loadConfig({ ...env, APP_BASE_URL: undefined, SSM_APP_BASE_URL: '/x' }).SSM_APP_BASE_URL).toBe('/x');
  });
  test('memory evidence store round-trips and reports missing objects', async () => {
    const s = new MemoryEvidenceStore();
    const { s3Key, sha256 } = await s.put('c', 'e', new Uint8Array([1]), 'x');
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await s.get(s3Key)).toEqual(new Uint8Array([1]));
    await expect(s.get('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
