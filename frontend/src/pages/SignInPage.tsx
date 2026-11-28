import { FormEvent, useState } from 'react';
import { confirmSignUp, signIn, signUp } from '../auth';
import { ErrorBox, useAction } from '../components';
import s from '../ui.module.css';

export function SignInPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [mode, setMode] = useState<'signIn' | 'signUp' | 'confirm'>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [consent, setConsent] = useState(false);
  const act = useAction(async () => {
    if (mode === 'signUp') { await signUp(email, password); setMode('confirm'); return; }
    if (mode === 'confirm') { await confirmSignUp(email, code); }
    await signIn(email, password);
    onSignedIn();
  });
  const submit = (e: FormEvent): void => { e.preventDefault(); void act.run(); };

  return (
    <section className={s.panel} style={{ maxWidth: 460, margin: '40px auto' }}>
      <div className={s.eyebrow}>{mode === 'signUp' ? 'Create account' : mode === 'confirm' ? 'Verify email' : 'Sign in'}</div>
      <h1>Buy in bulk without the phone calls</h1>
      <p className={s.muted}>Tell FindMyDeal what you need. It confirms the specification, gets dealer quotes, compares real costs and prepares the agreement. You approve every step.</p>
      <form onSubmit={submit}>
        <label className={s.label} htmlFor="email">Email</label>
        <input id="email" className={s.input} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={mode === 'confirm'} />
        {mode !== 'confirm' && (
          <>
            <label className={s.label} htmlFor="pw">Password</label>
            <input id="pw" className={s.input} type="password" autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'} required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
            {mode === 'signUp' && <p className={`${s.small} ${s.muted}`}>At least 8 characters with upper and lower case letters and a number.</p>}
          </>
        )}
        {mode === 'signUp' && (
          <label className={s.small} style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              I agree that FindMyDeal stores my purchase requests, uploads, dealer messages and call notes in India (AWS Mumbai) to run my purchases,
              uses AI services to read them, and contacts dealers only when I approve each step. I can delete any purchase and its data at any time.
            </span>
          </label>
        )}
        {mode === 'confirm' && (
          <>
            <label className={s.label} htmlFor="code">Verification code sent to your email</label>
            <input id="code" className={s.input} inputMode="numeric" required value={code} onChange={(e) => setCode(e.target.value.trim())} />
          </>
        )}
        <ErrorBox error={act.error} />
        <div className={s.actions}>
          <button className={s.btn} disabled={act.busy}>{act.busy ? 'Please wait…' : mode === 'signUp' ? 'Create account' : mode === 'confirm' ? 'Verify and sign in' : 'Sign in'}</button>
          {mode === 'signIn' && <button type="button" className={`${s.btn} ${s.sec}`} onClick={() => setMode('signUp')}>Create an account</button>}
          {mode !== 'signIn' && <button type="button" className={`${s.btn} ${s.sec}`} onClick={() => setMode('signIn')}>Back to sign in</button>}
        </div>
      </form>
    </section>
  );
}
