import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, useAction } from '../components';
import s from '../ui.module.css';

interface PublicAgreement { text: string; sha256: string; status: 'open' | 'accepted'; dealerName: string; buyerName: string }

/** Public page the dealer opens from WhatsApp. Acceptance needs an OTP sent to the dealer's WhatsApp number. */
export function AgreementPage({ token }: { token: string }) {
  const [a, setA] = useState<PublicAgreement | null>(null);
  const [otpSentUntil, setOtpSentUntil] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [agree, setAgree] = useState(false);
  const load = useAction(async () => setA(await api.publicGet<PublicAgreement>(`/public/agreements/${token}`)));
  useEffect(() => { void load.run(); }, [token]);
  const send = useAction(async () => setOtpSentUntil((await api.publicPost<{ expiresAt: string }>(`/public/agreements/${token}/otp`)).expiresAt));
  const accept = useAction(async () => { await api.publicPost(`/public/agreements/${token}/accept`, { otp }); await load.run(); });
  const submit = (e: FormEvent): void => { e.preventDefault(); void accept.run(); };

  return (
    <section className={s.panel} style={{ maxWidth: 820, margin: '0 auto' }}>
      <div className={s.eyebrow}>Purchase agreement</div>
      <ErrorBox error={load.error} />
      {a && (
        <>
          <h1>{a.buyerName} → {a.dealerName}</h1>
          {a.status === 'accepted'
            ? <div className={`${s.alert} ${s.alertOk}`} role="status"><strong>Accepted.</strong> Thank you. The buyer has been informed. Keep this page for your records.</div>
            : <p className={s.muted}>Please read the agreement. To accept, request an OTP on your WhatsApp and enter it below.</p>}
          <div className={s.doc}>{a.text}</div>
          <p className={`${s.mono} ${s.muted}`}>Document SHA-256: {a.sha256}</p>
          {a.status === 'open' && (
            <form onSubmit={submit} className={s.ask}>
              <label style={{ display: 'flex', gap: 10 }}><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I have read this agreement and accept it on behalf of {a.dealerName}.</label>
              <div className={s.actions}>
                <button type="button" className={`${s.btn} ${s.sec}`} disabled={!agree || send.busy} onClick={() => void send.run()}>{otpSentUntil ? 'Send OTP again' : 'Send OTP to my WhatsApp'}</button>
                {otpSentUntil && <span className={s.small}>OTP sent. Valid until {new Date(otpSentUntil).toLocaleTimeString('en-IN')}.</span>}
              </div>
              <ErrorBox error={send.error} />
              {otpSentUntil && (
                <>
                  <label className={s.label} htmlFor="otp">6-digit OTP</label>
                  <input id="otp" className={s.input} style={{ maxWidth: 200 }} inputMode="numeric" pattern="\d{6}" maxLength={6} required value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} />
                  <div className={s.actions}><button className={s.btn} disabled={!agree || otp.length !== 6 || accept.busy}>{accept.busy ? 'Accepting…' : 'Accept agreement'}</button></div>
                  <ErrorBox error={accept.error} />
                </>
              )}
            </form>
          )}
        </>
      )}
    </section>
  );
}
