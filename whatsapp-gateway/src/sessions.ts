import { EventEmitter } from 'node:events';
import makeWASocket, {
  AnyMessageContent, Browsers, DisconnectReason, downloadMediaMessage, fetchLatestBaileysVersion, makeCacheableSignalKeyStore, WAMessage, WASocket,
} from '@whiskeysockets/baileys';
import dayjs from 'dayjs';
import type { Logger } from 'pino';
import QRCode from 'qrcode';
import { hasStoredCreds, KeyValueStore, registry, useStoredAuthState } from './authState.js';
import { GatewayError, notLinked } from './errors.js';
import { SendPacer } from './pacing.js';
import { e164ToDigits, formatPairingCode, jidToE164 } from './phone.js';

export type LinkStatus = 'disconnected' | 'connecting' | 'qr' | 'pairing' | 'connected' | 'loggedOut';

export interface PublicState {
  readonly status: LinkStatus;
  /** PNG data URL of the current QR code, while status is "qr". */
  readonly qr: string | null;
  /** XXXX-XXXX pairing code, while status is "pairing". */
  readonly pairingCode: string | null;
  readonly phoneE164: string | null;
  readonly error: string | null;
  readonly updatedAt: string;
}

export interface InboundMessage {
  readonly tenantId: string;
  readonly fromE164: string;
  readonly waMessageId: string;
  readonly at: string;
  readonly text: string | null;
  readonly attachment: { readonly body: Buffer; readonly mimeType: string; readonly filename: string } | null;
}

export type OutboundContent =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'image'; readonly body: Buffer; readonly mimeType: string; readonly caption?: string }
  | { readonly kind: 'pdf'; readonly body: Buffer; readonly filename: string; readonly caption?: string };

export type LinkMethod = { readonly method: 'qr' } | { readonly method: 'pairing'; readonly phoneE164: string };

/** Attachments larger than this are not downloaded (matches the backend's upload limit). */
export const MAX_INBOUND_MEDIA_BYTES = 4 * 1024 * 1024;
/** Reconnect attempts after an unexpected drop, with exponential backoff capped at 30 s. */
export const MAX_RECONNECT_ATTEMPTS = 6;
const MAX_BACKOFF_MS = 30_000;
/** Message ids remembered per tenant to drop duplicate deliveries. */
const SEEN_IDS_PER_TENANT = 500;
const READABLE_MEDIA = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

/** Creates a Baileys socket; injected so tests can run without WhatsApp. */
export type SocketFactory = (auth: Awaited<ReturnType<typeof useStoredAuthState>>, logger: Logger) => Promise<WASocket>;

export const baileysSocketFactory: SocketFactory = async (auth, logger) => {
  // Use the WhatsApp Web version Baileys reports as current; falls back to the bundled one if the lookup fails.
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
  return makeWASocket({
    ...(version ? { version } : {}),
    auth: { creds: auth.state.creds, keys: makeCacheableSignalKeyStore(auth.state.keys, logger) },
    logger,
    browser: Browsers.ubuntu('FindMyDeal'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
  });
};

interface Session {
  sock: WASocket | null;
  state: PublicState;
  link: LinkMethod | null;
  pairingRequested: boolean;
  manualStop: boolean;
  attempts: number;
  seen: string[];
  timer: NodeJS.Timeout | null;
}

/**
 * One WhatsApp Web connection per tenant. Emits:
 *   "state"   (tenantId, PublicState)   on every status change
 *   "message" (InboundMessage)          for each new text/image/PDF from a phone number
 */
/**
 * A device is linked once WhatsApp has given it an identity. Pairing-code links also set `registered`, but QR links
 * leave it false and only set `me`, so checking `registered` alone dropped QR-linked sessions on every restart.
 */
export function isLinked(creds: { registered?: boolean; me?: unknown }): boolean {
  return !!creds.registered || !!creds.me;
}

export class SessionManager extends EventEmitter {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly store: KeyValueStore,
    private readonly logger: Logger,
    private readonly factory: SocketFactory = baileysSocketFactory,
    private readonly pacer: SendPacer = new SendPacer(),
  ) {
    super();
  }

  state(tenantId: string): PublicState {
    return this.sessions.get(tenantId)?.state ?? blank('disconnected');
  }

  /** Reconnects every tenant that was linked before the restart. */
  async restoreAll(): Promise<number> {
    const linked = await registry.list(this.store);
    for (const { tenantId } of linked) {
      if (await hasStoredCreds(this.store, tenantId)) await this.start(tenantId, null).catch((e) => this.logger.error({ tenantId, err: e }, 'restore failed'));
      else await registry.remove(this.store, tenantId);
    }
    return linked.length;
  }

  /** Starts linking with a QR code or an 8-character pairing code. A linked tenant just reconnects. */
  async connect(tenantId: string, link: LinkMethod): Promise<PublicState> {
    const s = this.sessions.get(tenantId);
    if (s?.state.status === 'connected') return s.state;
    if (link.method === 'pairing') e164ToDigits(link.phoneE164);
    await this.stop(tenantId, false);
    await this.start(tenantId, link);
    return this.state(tenantId);
  }

  /** Reconnects with stored credentials (no new QR). */
  async reconnect(tenantId: string): Promise<PublicState> {
    if (!(await hasStoredCreds(this.store, tenantId))) throw notLinked();
    await this.stop(tenantId, false);
    await this.start(tenantId, null);
    return this.state(tenantId);
  }

  /** Logs the linked device out of WhatsApp and deletes its stored credentials. */
  async disconnect(tenantId: string): Promise<PublicState> {
    const s = this.sessions.get(tenantId);
    if (s) s.manualStop = true;
    try { await s?.sock?.logout(); } catch (e) { this.logger.warn({ tenantId, err: e }, 'logout call failed; clearing credentials anyway'); }
    await this.stop(tenantId, true);
    const auth = await useStoredAuthState(this.store, tenantId);
    await auth.clear();
    await registry.remove(this.store, tenantId);
    this.setState(tenantId, blank('disconnected'));
    return this.state(tenantId);
  }

  async send(tenantId: string, toE164: string, content: OutboundContent): Promise<string> {
    const s = this.sessions.get(tenantId);
    if (!s?.sock || s.state.status !== 'connected') throw notLinked();
    const digits = e164ToDigits(toE164);
    return this.pacer.schedule(tenantId, digits, async () => {
      const sock = s.sock;
      if (!sock || s.state.status !== 'connected') throw notLinked();
      const [found] = (await sock.onWhatsApp(digits)) ?? [];
      if (!found?.exists) throw new GatewayError(422, 'NOT_ON_WHATSAPP', `${toE164} is not on WhatsApp`, 'Check the dealer\'s number or contact them another way');
      const msg: AnyMessageContent = content.kind === 'text' ? { text: content.text }
        : content.kind === 'image' ? { image: content.body, mimetype: content.mimeType, ...(content.caption ? { caption: content.caption } : {}) }
          : { document: content.body, mimetype: 'application/pdf', fileName: content.filename, ...(content.caption ? { caption: content.caption } : {}) };
      try {
        const sent = await sock.sendMessage(found.jid, msg);
        if (!sent?.key.id) throw new Error('no message id returned');
        return sent.key.id;
      } catch (e) {
        throw new GatewayError(502, 'WHATSAPP_ERROR', `WhatsApp send failed: ${(e as Error).message}`, 'Check that your phone is online, then try again');
      }
    });
  }

  /** Which numbers have a WhatsApp account, asked through the buyer's linked session (a lookup; no message is sent). */
  async check(tenantId: string, numbersE164: readonly string[]): Promise<{ e164: string; onWhatsApp: boolean }[]> {
    const s = this.sessions.get(tenantId);
    if (!s?.sock || s.state.status !== 'connected') throw notLinked();
    const out: { e164: string; onWhatsApp: boolean }[] = [];
    for (const e164 of numbersE164) {
      try {
        const [found] = (await s.sock.onWhatsApp(e164ToDigits(e164))) ?? [];
        out.push({ e164, onWhatsApp: !!found?.exists });
      } catch (e) {
        throw new GatewayError(502, 'WHATSAPP_ERROR', `WhatsApp lookup failed: ${(e as Error).message}`, 'Check that your phone is online, then try again');
      }
    }
    return out;
  }

  async shutdown(): Promise<void> {
    for (const tenantId of [...this.sessions.keys()]) await this.stop(tenantId, false);
  }

  // ---------- internals ----------

  private async start(tenantId: string, link: LinkMethod | null): Promise<void> {
    const auth = await useStoredAuthState(this.store, tenantId);
    if (!link && !isLinked(auth.state.creds)) throw notLinked();
    const session: Session = this.sessions.get(tenantId) ?? { sock: null, state: blank('connecting'), link, pairingRequested: false, manualStop: false, attempts: 0, seen: [], timer: null };
    session.link = link ?? session.link;
    session.pairingRequested = false;
    session.manualStop = false;
    this.sessions.set(tenantId, session);
    this.setState(tenantId, { ...blank('connecting'), phoneE164: session.state.phoneE164 });

    const log = this.logger.child({ tenantId });
    const sock = await this.factory(auth, log);
    session.sock = sock;
    sock.ev.on('creds.update', () => { void auth.saveCreds().catch((e) => log.error({ err: e }, 'saving credentials failed')); });

    sock.ev.on('connection.update', (u) => {
      if (session.sock !== sock) return;
      if (u.qr && !isLinked(auth.state.creds)) void this.onQr(tenantId, session, sock, u.qr, log);
      if (u.connection === 'open') {
        session.attempts = 0;
        const phoneE164 = jidToE164(sock.user?.id) ?? null;
        this.setState(tenantId, { ...blank('connected'), phoneE164 });
        void registry.put(this.store, tenantId, { phoneE164, linkedAt: dayjs().toISOString() }).catch((e) => log.error({ err: e }, 'registry update failed'));
      }
      if (u.connection === 'close') void this.onClose(tenantId, session, isLinked(auth.state.creds), u.lastDisconnect?.error, log);
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      if (type !== 'notify' || session.sock !== sock) return;
      for (const m of messages) void this.onMessage(tenantId, session, sock, m, log);
    });
  }

  private async onQr(tenantId: string, session: Session, sock: WASocket, qr: string, log: Logger): Promise<void> {
    if (session.link?.method === 'pairing') {
      if (session.pairingRequested) return;
      session.pairingRequested = true;
      try {
        const code = await sock.requestPairingCode(e164ToDigits(session.link.phoneE164));
        this.setState(tenantId, { ...blank('pairing'), pairingCode: formatPairingCode(code) });
      } catch (e) {
        log.error({ err: e }, 'pairing code request failed');
        this.setState(tenantId, { ...blank('disconnected'), error: 'Could not get a pairing code. Check the number and try again, or use the QR code.' });
      }
      return;
    }
    this.setState(tenantId, { ...blank('qr'), qr: await QRCode.toDataURL(qr, { margin: 1, width: 280 }) });
  }

  private async onClose(tenantId: string, session: Session, registered: boolean | undefined, error: unknown, log: Logger): Promise<void> {
    const code = (error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
    session.sock = null;
    if (session.manualStop) return;
    if (code === DisconnectReason.loggedOut) {
      log.warn('logged out from the phone');
      await (await useStoredAuthState(this.store, tenantId)).clear();
      await registry.remove(this.store, tenantId);
      this.setState(tenantId, { ...blank('loggedOut'), error: 'WhatsApp was unlinked from your phone. Link it again.' });
      return;
    }
    // After a QR scan WhatsApp asks for a restart (515); otherwise an unlinked session that closes has expired.
    if (!registered && code !== DisconnectReason.restartRequired) {
      this.setState(tenantId, { ...blank('disconnected'), error: 'The code expired before it was used. Start linking again.' });
      return;
    }
    if (session.attempts >= MAX_RECONNECT_ATTEMPTS) {
      this.setState(tenantId, { ...blank('disconnected'), phoneE164: session.state.phoneE164, error: 'Lost connection to WhatsApp. Press Reconnect.' });
      return;
    }
    const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(MAX_BACKOFF_MS, 1000 * 2 ** session.attempts);
    session.attempts += 1;
    log.info({ code, delay, attempt: session.attempts }, 'reconnecting');
    this.setState(tenantId, { ...blank('connecting'), phoneE164: session.state.phoneE164 });
    session.timer = setTimeout(() => {
      session.timer = null;
      void this.start(tenantId, session.link).catch((e) => {
        log.error({ err: e }, 'reconnect failed');
        this.setState(tenantId, { ...blank('disconnected'), error: 'Reconnect failed. Press Reconnect or link again.' });
      });
    }, delay);
  }

  private async onMessage(tenantId: string, session: Session, sock: WASocket, m: WAMessage, log: Logger): Promise<void> {
    if (m.key.fromMe || !m.message || !m.key.id) return;
    if (session.seen.includes(m.key.id)) return;
    session.seen.push(m.key.id);
    if (session.seen.length > SEEN_IDS_PER_TENANT) session.seen.shift();
    // v7 addresses some chats by LID; the phone-number JID is then in remoteJidAlt.
    const fromE164 = jidToE164(m.key.remoteJidAlt) ?? jidToE164(m.key.remoteJid);
    if (!fromE164) return;
    const inner = m.message.ephemeralMessage?.message ?? m.message;
    const doc = inner.documentMessage ?? inner.documentWithCaptionMessage?.message?.documentMessage;
    const image = inner.imageMessage;
    const text = inner.conversation ?? inner.extendedTextMessage?.text ?? image?.caption ?? doc?.caption ?? null;
    let attachment: InboundMessage['attachment'] = null;
    const media = image ? { mimeType: (image.mimetype ?? 'image/jpeg').split(';')[0], size: Number(image.fileLength ?? 0), filename: `photo-${m.key.id.slice(-6)}.jpg` }
      : doc ? { mimeType: (doc.mimetype ?? '').split(';')[0], size: Number(doc.fileLength ?? 0), filename: doc.fileName ?? `document-${m.key.id.slice(-6)}.pdf` } : null;
    if (media) {
      if (!READABLE_MEDIA.has(media.mimeType)) log.info({ mimeType: media.mimeType }, 'skipping unsupported attachment');
      else if (media.size > MAX_INBOUND_MEDIA_BYTES) log.info({ size: media.size }, 'skipping attachment over size limit');
      else {
        try {
          const body = await downloadMediaMessage(m, 'buffer', {}, { logger: log, reuploadRequest: sock.updateMediaMessage });
          attachment = { body, mimeType: media.mimeType, filename: media.filename };
        } catch (e) { log.error({ err: e }, 'media download failed'); }
      }
    }
    if (!text && !attachment) return;
    const ts = Number(m.messageTimestamp ?? 0);
    this.emit('message', { tenantId, fromE164, waMessageId: m.key.id, at: (ts ? dayjs.unix(ts) : dayjs()).toISOString(), text, attachment } satisfies InboundMessage);
  }

  private async stop(tenantId: string, forget: boolean): Promise<void> {
    const s = this.sessions.get(tenantId);
    if (!s) return;
    s.manualStop = true;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    const sock = s.sock;
    s.sock = null;
    try { sock?.end(undefined); } catch (e) { this.logger.warn({ tenantId, err: e }, 'socket end failed'); }
    if (forget) this.sessions.delete(tenantId);
  }

  private setState(tenantId: string, state: Omit<PublicState, 'updatedAt'>): void {
    const s = this.sessions.get(tenantId);
    const full: PublicState = { ...state, updatedAt: dayjs().toISOString() };
    if (s) s.state = full;
    this.emit('state', tenantId, full);
  }
}

function blank(status: LinkStatus): Omit<PublicState, 'updatedAt'> & { updatedAt: string } {
  return { status, qr: null, pairingCode: null, phoneE164: null, error: null, updatedAt: dayjs().toISOString() };
}
