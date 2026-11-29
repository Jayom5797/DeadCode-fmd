import { FormEvent, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { idToken } from '../auth';
import { ErrorBox, Tag, useAction, Waves } from '../components';
import { IconRefresh, IconShield } from '../icons';
import s from '../ui.module.css';
import { DealerContacts } from './DealerContacts';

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
  constructor(message: string, public readonly action: string, public readonly code: string | null = null) { super(message); }
}

async function gw(method: 'GET' | 'POST', path: string, body?: unknown): Promise<WaState> {
  const r = await fetch(`/wa/api${path}`, {
    method,
    headers: { authorization: `Bearer ${await idToken()}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j: unknown = await r.json().catch(() => null);
  if (!r.ok) {
    const e = (j as { error?: { code?: string; message?: string; action?: string } } | null)?.error ?? null;
    throw new GatewayError(e?.message ?? `WhatsApp service error (HTTP ${r.status})`, e?.action ?? 'Try again in a minute', e?.code ?? null);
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

  const toE164 = (raw: string): string | null => {
    const digits = raw.replace(/[^\d+]/g, '');
    if (!digits) return null;
    return digits.startsWith('+') ? digits : `+91${digits.slice(-10)}`;
  };
  const requestCode = (): void => {
    const e164 = toE164(phone);
    if (e164) void act.run(() => gw('POST', '/connect', { method: 'pairing', phoneE164: e164 }));
  };
  const pair = (e: FormEvent): void => { e.preventDefault(); requestCode(); };
  const newQr = (): void => void act.run(() => gw('POST', '/connect', { method: 'qr' }));
  // "Reconnect" only works when a session was saved before; say that plainly instead of the gateway's generic message.
  const reconnect = (): void => void act.run(async () => {
    try { return await gw('POST', '/reconnect'); } catch (e) {
      if (e instanceof GatewayError && e.code === 'NOT_LINKED') throw new GatewayError('There is no saved WhatsApp session to reconnect yet', 'Link your WhatsApp first with a QR code or a pairing code', e.code);
      throw e;
    }
  });
  const st = state?.status ?? 'disconnected';
  const [label, kind] = LABEL[st];
  const linking = st === 'qr' || st === 'pairing' || st === 'connecting';

  return (
    <>
      <section className={`${s.heroBg} ${s.heroCard}`} aria-labelledby="wa-title">
        <div className={s.eyebrow}>WhatsApp</div>
        <h1 id="wa-title" className={s.heroTitle}>{st === 'connected' ? 'Your WhatsApp is linked' : 'Link your WhatsApp'}</h1>
        <p className={s.heroSub}>
          FindMyDeal sends quote requests, follow-ups and agreements from your own WhatsApp number, and reads dealer replies, photos and PDFs.
          It works like WhatsApp Web: your phone stays the main device.
        </p>
        <div className={`${s.glass} ${s.prompt}`}>
          <div className={s.waStatus}>
            <span className={`${s.waDot} ${st === 'connected' ? s.waDotOn : linking ? s.waDotWait : ''}`} aria-hidden="true" />
            <strong>Status:</strong> <Tag kind={kind}>{label}</Tag>
            {state?.phoneE164 && <span className={s.waPhone}>{state.phoneE164}</span>}
            <span className={s.spacer} />
            <span className={`${s.small} ${s.muted}`}>{live ? 'Live' : 'Live updates offline'}</span>
          </div>
          {state?.error && <div className={`${s.alert} ${s.alertBad}`}>{state.error}</div>}
          <ErrorBox error={act.error} />

          {st === 'qr' && state?.qr && (
            <div className={`${s.ask} ${s.waCodeBox}`}>
              <img className={s.waQr} src={state.qr} alt="WhatsApp link QR code" width={280} height={280} />
              <p>On your phone: WhatsApp → Settings → Linked devices → Link a device, then scan this code. It refreshes automatically.</p>
              <button className={`${s.btn} ${s.sec} ${s.sm}`} disabled={act.busy} onClick={newQr}><IconRefresh />Get a new QR code</button>
            </div>
          )}
          {st === 'pairing' && state?.pairingCode && (
            <div className={`${s.ask} ${s.waCodeBox}`}>
              <div className={s.waPairCode}>{state.pairingCode}</div>
              <p>On your phone: WhatsApp → Settings → Linked devices → Link a device → <em>Link with phone number instead</em>, then enter this code.</p>
              <button className={`${s.btn} ${s.sec} ${s.sm}`} disabled={act.busy || !toE164(phone)} onClick={requestCode}><IconRefresh />{act.busy ? 'Getting a new code…' : 'Get a new code'}</button>
              {!toE164(phone) && <p className={`${s.small} ${s.muted}`}>Enter your WhatsApp number below to get a new code.</p>}
            </div>
          )}

          {st !== 'connected' && (
            <>
              <div className={s.actions}>
                <button className={s.btn} disabled={act.busy || st === 'qr' || st === 'connecting'} onClick={newQr}>Link with QR code</button>
                {!linking && <button className={`${s.btn} ${s.sec}`} disabled={act.busy} onClick={reconnect}>Reconnect saved session</button>}
              </div>
              <form className={s.waPairForm} onSubmit={pair}>
                <label className={s.small} htmlFor="wa-phone">Or link with an 8-character code. Your WhatsApp number:</label>
                <div className={s.waPairRow}>
                  <input id="wa-phone" className={s.input} inputMode="tel" required pattern="[+\d\s-]{10,16}" placeholder="98220 12345" value={phone} onChange={(e) => setPhone(e.target.value)} />
                  <button className={`${s.btn} ${s.sec}`} disabled={act.busy || st === 'connecting'}>{st === 'pairing' ? 'Get a new code' : 'Get pairing code'}</button>
                </div>
              </form>
            </>
          )}
          {st === 'connected' && (
            <div className={s.promptRow}>
              <span className={`${s.small} ${s.muted}`}>Quote requests and agreements go out from this number after you approve them in a purchase.</span>
              <span className={s.spacer} />
              <button className={`${s.btn} ${s.danger}`} disabled={act.busy} onClick={() => { if (window.confirm('Unlink WhatsApp from FindMyDeal? Dealer replies will no longer be read.')) void act.run(() => gw('POST', '/disconnect')); }}>Disconnect</button>
            </div>
          )}
          <details className={s.waNote}>
            <summary>About this connection</summary>
            <p>This uses an unofficial WhatsApp Web connection. WhatsApp may restrict numbers that message many new contacts. Use a number you can afford to have restricted; messages are spaced out and limited to 40 new contacts a day.</p>
          </details>
        </div>
        <div className={s.trustNote}><IconShield />Nothing is sent without your approval in a purchase.</div>
        <Waves />
      </section>
      <DealerContacts />
    </>
  );
}
