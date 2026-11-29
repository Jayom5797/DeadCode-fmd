import { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import { BufferJSON, initAuthCreds } from '@whiskeysockets/baileys';
import pino from 'pino';
import { io as ioClient } from 'socket.io-client';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { credsPk, MemoryKeyValueStore, registry, REGISTRY_PK, useStoredAuthState } from '../src/authState.js';
import { createForwarder } from '../src/forwarder.js';
import { DAILY_NEW_RECIPIENTS, MIN_GAP_MS, SendPacer } from '../src/pacing.js';
import { assertTenantId, e164ToDigits, formatPairingCode, jidToE164 } from '../src/phone.js';
import { createGatewayServer } from '../src/server.js';
import { InboundMessage, isLinked, SessionManager, SocketFactory } from '../src/sessions.js';

const logger = pino({ level: 'silent' });
const TENANT = 'a1037d8a-2051-7065-a5fc-5949361b4483';
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Minimal stand-in for a Baileys socket: tests drive its events. */
function fakeSocket() {
  const ev = new EventEmitter();
  return {
    ev: { on: (e: string, f: (...a: unknown[]) => void) => ev.on(e, f) },
    fire: (e: string, payload: unknown) => ev.emit(e, payload),
    user: { id: '919800000001:7@s.whatsapp.net' },
    onWhatsApp: vi.fn(async (d: string) => [{ exists: d !== '919999999999', jid: `${d}@s.whatsapp.net` }]),
    sendMessage: vi.fn(async () => ({ key: { id: 'WAMSG1' } })),
    requestPairingCode: vi.fn(async () => 'ABCD1234'),
    logout: vi.fn(async () => undefined),
    end: vi.fn(),
    updateMediaMessage: vi.fn(),
  };
}

function setup() {
  const store = new MemoryKeyValueStore();
  const sockets: ReturnType<typeof fakeSocket>[] = [];
  const factory: SocketFactory = async () => { const s = fakeSocket(); sockets.push(s); return s as never; };
  const pacer = new SendPacer({ now: () => 0, sleep: async () => undefined }, () => 0);
  const manager = new SessionManager(store, logger, factory, pacer);
  const states: string[] = [];
  manager.on('state', (_t: string, s: { status: string }) => states.push(s.status));
  return { store, sockets, manager, states };
}

async function markRegistered(store: MemoryKeyValueStore): Promise<void> {
  const creds = { ...initAuthCreds(), registered: true };
  await store.putMany(credsPk(TENANT), [{ sk: 'creds', value: JSON.stringify(creds, BufferJSON.replacer) }]);
}

describe('phone helpers', () => {
  test('tenant ids, numbers and JIDs', () => {
    expect(assertTenantId(TENANT)).toBe(TENANT);
    expect(() => assertTenantId('../etc')).toThrow();
    expect(e164ToDigits('+919822012345')).toBe('919822012345');
    expect(() => e164ToDigits('9822012345')).toThrow(/Invalid phone/);
    expect(jidToE164('919822012345:12@s.whatsapp.net')).toBe('+919822012345');
    expect(jidToE164('12036300@g.us')).toBeNull();
    expect(jidToE164('1234567890@lid')).toBeNull();
    expect(formatPairingCode('abcd1234')).toBe('ABCD-1234');
  });
});

describe('send pacing', () => {
  test('spaces sends per tenant and caps new recipients per day', async () => {
    let t = 0;
    const waits: number[] = [];
    const pacer = new SendPacer({ now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; } }, () => 0);
    await pacer.schedule('t1', 'a', async () => 1);
    await pacer.schedule('t1', 'b', async () => 2);
    expect(waits).toEqual([MIN_GAP_MS]);
    for (let i = 0; i < DAILY_NEW_RECIPIENTS - 2; i++) await pacer.schedule('t1', `r${i}`, async () => 0);
    await expect(pacer.schedule('t1', 'one-too-many', async () => 0)).rejects.toThrow(/Daily limit/);
    await expect(pacer.schedule('t1', 'a', async () => 'repeat ok')).resolves.toBe('repeat ok');
    await expect(pacer.schedule('t2', 'x', async () => 'other tenant ok')).resolves.toBe('other tenant ok');
  });
});

describe('stored auth state', () => {
  test('round-trips creds and keys per tenant, and clears', async () => {
    const store = new MemoryKeyValueStore();
    const a = await useStoredAuthState(store, TENANT);
    await a.state.keys.set({ 'pre-key': { 1: { public: Buffer.from([1, 2]), private: Buffer.from([3]) } } });
    await a.saveCreds();
    const b = await useStoredAuthState(store, TENANT);
    expect(b.state.creds.noiseKey.public).toEqual(a.state.creds.noiseKey.public);
    expect(await b.state.keys.get('pre-key', ['1', '2'])).toEqual({ 1: { public: Buffer.from([1, 2]), private: Buffer.from([3]) } });
    await b.state.keys.set({ 'pre-key': { 1: null } });
    expect(await b.state.keys.get('pre-key', ['1'])).toEqual({});
    expect(store.data.has(credsPk('other-tenant'))).toBe(false);
    await b.clear();
    expect(store.data.has(credsPk(TENANT))).toBe(false);
  });
});

describe('session manager', () => {
  test('QR linking: QR image, then connected and registered', async () => {
    const { manager, sockets, store, states } = setup();
    await manager.connect(TENANT, { method: 'qr' });
    sockets[0].fire('connection.update', { qr: '2@abc,def' });
    await vi.waitFor(() => expect(manager.state(TENANT).status).toBe('qr'));
    expect(manager.state(TENANT).qr).toMatch(/^data:image\/png;base64,/);
    sockets[0].fire('connection.update', { connection: 'open' });
    expect(manager.state(TENANT)).toMatchObject({ status: 'connected', phoneE164: '+919800000001', qr: null });
    await flush();
    expect((await registry.list(store)).map((r) => r.tenantId)).toEqual([TENANT]);
    expect(states).toEqual(['connecting', 'qr', 'connected']);
  });

  test('pairing-code linking asks once and shows XXXX-XXXX', async () => {
    const { manager, sockets } = setup();
    await manager.connect(TENANT, { method: 'pairing', phoneE164: '+919800000001' });
    sockets[0].fire('connection.update', { qr: 'q1' });
    sockets[0].fire('connection.update', { qr: 'q2' });
    await vi.waitFor(() => expect(manager.state(TENANT).status).toBe('pairing'));
    expect(manager.state(TENANT).pairingCode).toBe('ABCD-1234');
    expect(sockets[0].requestPairingCode).toHaveBeenCalledTimes(1);
    expect(sockets[0].requestPairingCode).toHaveBeenCalledWith('919800000001');
    await expect(manager.connect(TENANT, { method: 'pairing', phoneE164: '98000' })).rejects.toThrow(/Invalid phone/);
  });

  test('unregistered session that closes expires instead of looping', async () => {
    const { manager, sockets } = setup();
    await manager.connect(TENANT, { method: 'qr' });
    sockets[0].fire('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 408 } } } });
    await vi.waitFor(() => expect(manager.state(TENANT).status).toBe('disconnected'));
    expect(manager.state(TENANT).error).toMatch(/expired/);
    expect(sockets).toHaveLength(1);
  });

  test('restores a QR-linked tenant (identity set, "registered" false) after restart', async () => {
    const { manager, sockets, store } = setup();
    const creds = { ...initAuthCreds(), registered: false, me: { id: '919800000001:2@s.whatsapp.net' } };
    await store.putMany(credsPk(TENANT), [{ sk: 'creds', value: JSON.stringify(creds, BufferJSON.replacer) }]);
    await registry.put(store, TENANT, { phoneE164: '+919800000001', linkedAt: 'x' });
    await manager.restoreAll();
    expect(sockets).toHaveLength(1);
    sockets[0].fire('connection.update', { connection: 'open' });
    expect(manager.state(TENANT).status).toBe('connected');
    expect(isLinked({ registered: false })).toBe(false);
  });

  test('restores linked tenants after restart and reconnects after a drop', async () => {
    const { manager, sockets, store } = setup();
    await markRegistered(store);
    await registry.put(store, TENANT, { phoneE164: '+919800000001', linkedAt: 'x' });
    await registry.put(store, 'b2222222-0000-0000-0000-000000000000', { phoneE164: null, linkedAt: 'x' });
    expect(await manager.restoreAll()).toBe(2);
    expect(sockets).toHaveLength(1);
    expect((await registry.list(store)).map((r) => r.tenantId)).toEqual([TENANT]);
    sockets[0].fire('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 515 } } } });
    await vi.waitFor(() => expect(sockets).toHaveLength(2));
    sockets[1].fire('connection.update', { connection: 'open' });
    expect(manager.state(TENANT).status).toBe('connected');
  });

  test('logout from the phone clears stored credentials', async () => {
    const { manager, sockets, store } = setup();
    await markRegistered(store);
    await manager.reconnect(TENANT);
    sockets[0].fire('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });
    await vi.waitFor(() => expect(manager.state(TENANT).status).toBe('loggedOut'));
    expect(store.data.has(credsPk(TENANT))).toBe(false);
    await expect(manager.reconnect(TENANT)).rejects.toThrow(/not linked/);
  });

  test('disconnect logs out and removes credentials and registry', async () => {
    const { manager, sockets, store } = setup();
    await markRegistered(store);
    await registry.put(store, TENANT, { phoneE164: null, linkedAt: 'x' });
    await manager.reconnect(TENANT);
    sockets[0].fire('connection.update', { connection: 'open' });
    expect((await manager.disconnect(TENANT)).status).toBe('disconnected');
    expect(sockets[0].logout).toHaveBeenCalled();
    expect(store.data.has(credsPk(TENANT))).toBe(false);
    expect((await store.list(REGISTRY_PK)).length).toBe(0);
  });

  test('sends text, image and PDF; rejects unknown numbers and unlinked tenants', async () => {
    const { manager, sockets, store } = setup();
    await expect(manager.send(TENANT, '+919800000002', { kind: 'text', text: 'hi' })).rejects.toThrow(/not linked/);
    await markRegistered(store);
    await manager.reconnect(TENANT);
    sockets[0].fire('connection.update', { connection: 'open' });
    expect(await manager.send(TENANT, '+919800000002', { kind: 'text', text: 'hi' })).toBe('WAMSG1');
    await manager.send(TENANT, '+919800000002', { kind: 'pdf', body: Buffer.from('%PDF'), filename: 'agreement.pdf', caption: 'Agreement' });
    await manager.send(TENANT, '+919800000002', { kind: 'image', body: Buffer.from([1]), mimeType: 'image/png' });
    expect(sockets[0].sendMessage.mock.calls.map((c) => Object.keys(c[1] as object)[0])).toEqual(['text', 'document', 'image']);
    expect((sockets[0].sendMessage.mock.calls[1][1] as { mimetype: string }).mimetype).toBe('application/pdf');
    await expect(manager.send(TENANT, '+919999999999', { kind: 'text', text: 'x' })).rejects.toThrow(/not on WhatsApp/);
    expect(await manager.check(TENANT, ['+919800000002', '+919999999999'])).toEqual([{ e164: '+919800000002', onWhatsApp: true }, { e164: '+919999999999', onWhatsApp: false }]);
    expect(sockets[0].sendMessage.mock.calls).toHaveLength(3);
  });
  test('check needs a linked WhatsApp', async () => {
    const { manager } = setup();
    await expect(manager.check(TENANT, ['+919800000002'])).rejects.toThrow(/not linked/);
  });

  test('inbound: phone numbers only (incl. LID with phone alt), text and captions, duplicates dropped', async () => {
    const { manager, sockets, store } = setup();
    await markRegistered(store);
    await manager.reconnect(TENANT);
    const got: InboundMessage[] = [];
    manager.on('message', (m: InboundMessage) => got.push(m));
    const up = (messages: unknown[]) => sockets[0].fire('messages.upsert', { type: 'notify', messages });
    up([
      { key: { id: 'm1', remoteJid: '919800000002@s.whatsapp.net', fromMe: false }, message: { conversation: 'Hinge Rs 48' }, messageTimestamp: 1736379042 },
      { key: { id: 'm1', remoteJid: '919800000002@s.whatsapp.net', fromMe: false }, message: { conversation: 'Hinge Rs 48' } },
      { key: { id: 'm2', remoteJid: '1234@lid', remoteJidAlt: '919800000003@s.whatsapp.net', fromMe: false }, message: { extendedTextMessage: { text: 'Delivery 5 days' } } },
      { key: { id: 'm3', remoteJid: '12036300@g.us', fromMe: false }, message: { conversation: 'group chatter' } },
      { key: { id: 'm4', remoteJid: '919800000002@s.whatsapp.net', fromMe: true }, message: { conversation: 'my own message' } },
      { key: { id: 'm5', remoteJid: '919800000002@s.whatsapp.net', fromMe: false }, message: { audioMessage: { mimetype: 'audio/ogg' } } },
    ]);
    await vi.waitFor(() => expect(got).toHaveLength(2));
    expect(got.map((m) => [m.fromE164, m.text])).toEqual([['+919800000002', 'Hinge Rs 48'], ['+919800000003', 'Delivery 5 days']]);
    expect(got[0].at).toBe('2025-01-08T23:30:42.000Z');
  });
});

describe('HTTP and Socket.IO', () => {
  const servers: { close: () => void }[] = [];
  afterEach(() => { servers.splice(0).forEach((s) => s.close()); });

  async function start() {
    const ctx = setup();
    const verify = async (t: string): Promise<string> => { if (t === 'good') return TENANT; throw new Error('bad token'); };
    const { http, io } = createGatewayServer({ manager: ctx.manager, verify, internalSecret: async () => 's3cret', logger });
    await new Promise<void>((r) => http.listen(0, r));
    servers.push({ close: () => { io.close(); http.close(); } });
    const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    return { ...ctx, base };
  }

  test('buyer routes need a valid token; internal send needs the secret', async () => {
    const { base, sockets, store } = await start();
    expect((await fetch(`${base}/wa/health`)).status).toBe(200);
    expect((await fetch(`${base}/wa/api/status`)).status).toBe(401);
    expect((await fetch(`${base}/wa/api/status`, { headers: { authorization: 'Bearer bad' } })).status).toBe(401);
    const st = await fetch(`${base}/wa/api/status`, { headers: { authorization: 'Bearer good' } });
    expect(await st.json()).toMatchObject({ status: 'disconnected' });
    const bad = await fetch(`${base}/wa/api/connect`, { method: 'POST', headers: { authorization: 'Bearer good', 'content-type': 'application/json' }, body: JSON.stringify({ method: 'pairing', phoneE164: '123' }) });
    expect(bad.status).toBe(400);

    const send = (secret: string, body: unknown) => fetch(`${base}/wa/internal/send`, { method: 'POST', headers: { 'x-fmd-gateway-secret': secret, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect((await send('wrong', {})).status).toBe(403);
    const notLinked = await send('s3cret', { tenantId: TENANT, toE164: '+919800000002', content: { kind: 'text', text: 'hi' } });
    expect(notLinked.status).toBe(409);
    expect((await notLinked.json()).error.code).toBe('NOT_LINKED');
    await markRegistered(store);
    await fetch(`${base}/wa/api/reconnect`, { method: 'POST', headers: { authorization: 'Bearer good' } });
    sockets[0].fire('connection.update', { connection: 'open' });
    const ok = await send('s3cret', { tenantId: TENANT, toE164: '+919800000002', content: { kind: 'pdf', base64: Buffer.from('%PDF').toString('base64'), filename: 'a.pdf' } });
    expect(await ok.json()).toEqual({ messageId: 'WAMSG1' });
  });

  test('socket clients get their own tenant state in real time', async () => {
    const { base, manager, sockets } = await start();
    await expect(new Promise((resolve, reject) => {
      const c = ioClient(base, { path: '/wa/socket.io', auth: { token: 'bad' }, transports: ['websocket'] });
      c.on('connect_error', (e) => { c.close(); resolve(e.message); });
      c.on('connect', () => { c.close(); reject(new Error('should not connect')); });
    })).resolves.toBe('Session expired');

    const c = ioClient(base, { path: '/wa/socket.io', auth: { token: 'good' }, transports: ['websocket'] });
    const seen: string[] = [];
    c.on('wa:state', (s: { status: string }) => seen.push(s.status));
    await vi.waitFor(() => expect(seen).toEqual(['disconnected']));
    await manager.connect(TENANT, { method: 'qr' });
    sockets[0].fire('connection.update', { qr: 'q' });
    await vi.waitFor(() => expect(seen).toContain('qr'));
    c.close();
  });
});

describe('forwarder', () => {
  const msg: InboundMessage = { tenantId: TENANT, fromE164: '+919800000002', waMessageId: 'm1', at: 'now', text: 'Rs 48', attachment: { body: Buffer.from('%PDF'), mimeType: 'application/pdf', filename: 'q.pdf' } };
  test('posts with the secret and retries server errors only', async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response('x', { status: 502 })).mockRejectedValueOnce(new Error('net')).mockResolvedValueOnce(new Response('{"routed":true}'));
    const fwd = createForwarder({ backendBaseUrl: async () => 'https://app.example/', secret: async () => 's', logger, fetchImpl: f, sleep: async () => undefined });
    expect(await fwd(msg)).toBe('delivered');
    expect(f).toHaveBeenCalledTimes(3);
    expect(f.mock.calls[0][0]).toBe('https://app.example/api/internal/whatsapp/inbound');
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body).toMatchObject({ tenantId: TENANT, fromE164: '+919800000002', attachment: { fileBase64: 'JVBERg==', mimeType: 'application/pdf' } });
    const rejected = createForwarder({ backendBaseUrl: async () => 'https://x', secret: async () => 's', logger, fetchImpl: vi.fn().mockResolvedValue(new Response('no', { status: 400 })), sleep: async () => undefined });
    expect(await rejected(msg)).toBe('rejected');
    const failing = createForwarder({ backendBaseUrl: async () => 'https://x', secret: async () => 's', logger, fetchImpl: vi.fn().mockRejectedValue(new Error('down')), sleep: async () => undefined });
    expect(await failing(msg)).toBe('failed');
  });
});
