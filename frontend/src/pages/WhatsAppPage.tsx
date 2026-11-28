import { FormEvent, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { idToken } from '../auth';
import { ErrorBox, Tag, useAction } from '../components';
import s from '../ui.module.css';

/** Mirrors whatsapp-gateway/src/sessions.ts PublicState. */
interface WaState {
  status: 'disconnected' | 'connecting' | 'qr' | 'pairing' | 'connected' | 'loggedOut';
  qr: string | null;
  pairingCode: string | null;
  phoneE164: string | null;
  error: string | null;
  updatedAt: string;
}

class GatewayError extends Error {
  constructor(message: string, public readonly action: string) { super(message); }
}

async function gw(method: 'GET' | 'POST', path: string, body?: unknown): Promise<WaState> {
  const r = await fetch(`/wa/api${path}`, {
    method,
    headers: { authorization: `Bearer ${await idToken()}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j: unknown = await r.json().catch(() => null);
  if (!r.ok) {
    const e = (j as { error?: { message?: string; action?: string } } | null)?.error ?? null;
    throw new GatewayError(e?.message ?? `WhatsApp service error (HTTP ${r.status})`, e?.action ?? 'Try again in a minute');
  }
  return j as WaState;
}

const LABEL: Record<WaState['status'], [string, 'ok' | 'warn' | 'bad' | 'info' | 'gray']> = {
  connected: ['Connected', 'ok'], connecting: ['Connecting…', 'info'], qr: ['Waiting for QR scan', 'warn'], pairing: ['Waiting for pairing code', 'warn'],
  disconnected: ['Not linked', 'gray'], loggedOut: ['Unlinked from phone', 'bad'],
};

/** Link the buyer's own WhatsApp (WhatsApp Web style). Quote requests and agreements go out from this number. */
export function WhatsAppPage() {
  const [state, setState] = useState<WaState | null>(null);
  const [live, setLive] = useState(false);
  const [phone, setPhone] = useState('');
  const act = useAction(async (fn: () => Promise<WaState>) => setState(await fn()));

  useEffect(() => {
    let socket: Socket | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const token = await idToken();
        if (cancelled) return;
        socket = io({ path: '/wa/socket.io', auth: { token }, transports: ['websocket', 'polling'] });
        socket.on('connect', () => setLive(true));
        socket.on('disconnect', () => setLive(false));
        socket.on('connect_error', (e) => { setLive(false); act.setError(new GatewayError(`Live updates unavailable: ${e.message}`, 'Refresh the page; if it repeats, sign in again')); });
        socket.on('wa:state', (st: WaState) => setState(st));
      } catch (e) { act.setError(e); }
    })();
    void act.run(() => gw('GET', '/status'));
    return () => { cancelled = true; socket?.close(); };
  }, []);

  const pair = (e: FormEvent): void => {
    e.preventDefault();
    const digits = phone.replace(/[^\d+]/g, '');
    const e164 = digits.startsWith('+') ? digits : `+91${digits.slice(-10)}`;
    void act.run(() => gw('POST', '/connect', { method: 'pairing', phoneE164: e164 }));
  };
  const st = state?.status ?? 'disconnected';
  const [label, kind] = LABEL[st];
  const linking = st === 'qr' || st === 'pairing' || st === 'connecting';

  return (
    <section className={s.panel} style={{ maxWidth: 760, margin: '0 auto' }}>
      <div className={s.eyebrow}>WhatsApp</div>
      <h1>Link your WhatsApp</h1>
      <p className={s.muted}>
        FindMyDeal sends quote requests, follow-ups and agreements from your own WhatsApp number, and reads dealer replies, photos and PDFs.
        It works like WhatsApp Web: your phone stays the main device. Nothing is sent without your approval in a purchase.
      </p>
      <div className={`${s.alert} ${s.alertWarn}`}>
        This uses an unofficial WhatsApp Web connection. WhatsApp may restrict numbers that message many new contacts. Use a number you can afford to have restricted; messages are spaced out and limited to 40 new contacts a day.
      </div>
      <div className={s.actions}>
        <strong>Status:</strong> <Tag kind={kind}>{label}</Tag>
        {state?.phoneE164 && <span>{state.phoneE164}</span>}
        <span className={`${s.small} ${s.muted}`}>{live ? 'Live' : 'Live updates offline'}</span>
      </div>
      {state?.error && <div className={`${s.alert} ${s.alertBad}`}>{state.error}</div>}
      <ErrorBox error={act.error} />

      {st === 'qr' && state?.qr && (
        <div className={s.ask} style={{ textAlign: 'center' }}>
          <img src={state.qr} alt="WhatsApp link QR code" width={280} height={280} />
          <p>On your phone: WhatsApp → Settings → Linked devices → Link a device, then scan this code. It refreshes automatically.</p>
        </div>
      )}
      {st === 'pairing' && state?.pairingCode && (
        <div className={s.ask} style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: '0.15em', fontFamily: 'ui-monospace, Consolas, monospace' }}>{state.pairingCode}</div>
          <p>On your phone: WhatsApp → Settings → Linked devices → Link a device → <em>Link with phone number instead</em>, then enter this code.</p>
        </div>
      )}

      {st !== 'connected' && (
        <>
          <div className={s.actions}>
            <button className={s.btn} disabled={act.busy || linking} onClick={() => void act.run(() => gw('POST', '/connect', { method: 'qr' }))}>Link with QR code</button>
            <button className={`${s.btn} ${s.sec}`} disabled={act.busy} onClick={() => void act.run(() => gw('POST', '/reconnect'))}>Reconnect saved session</button>
          </div>
          <form className={s.actions} onSubmit={pair}>
            <label className={s.small} htmlFor="wa-phone">Or link with an 8-character code. Your WhatsApp number:</label>
            <input id="wa-phone" className={s.input} style={{ maxWidth: 220 }} inputMode="tel" required pattern="[+\d\s-]{10,16}" placeholder="98220 12345" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <button className={`${s.btn} ${s.sec}`} disabled={act.busy || linking}>Get pairing code</button>
          </form>
        </>
      )}
      {st === 'connected' && (
        <div className={s.actions}>
          <span className={s.spacer} />
          <button className={`${s.btn} ${s.danger}`} disabled={act.busy} onClick={() => { if (window.confirm('Unlink WhatsApp from FindMyDeal? Dealer replies will no longer be read.')) void act.run(() => gw('POST', '/disconnect')); }}>Disconnect</button>
        </div>
      )}
    </section>
  );
}
