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
  const title = mode === 'signUp' ? 'Create your account' : mode === 'confirm' ? 'Verify your email' : 'Sign in to your account';
  const subtitle = mode === 'signUp' ? 'Start buying in bulk with dealer quotes on WhatsApp.'
    : mode === 'confirm' ? `Enter the verification code we sent to ${email}.`
      : 'Welcome back. Pick up your purchases where you left off.';

  return (
    <div className={s.auth}>
      <div className={s.authFrame}>
        <div className={s.authArt}>
          <div className={s.authLogo}><span className={`${s.logo} ${s.logoLight}`} aria-hidden="true">F</span>FindMyDeal</div>
          <h1 className={s.authTitle}>Buy in bulk without the phone calls</h1>
          <p className={s.authSub}>Tell FindMyDeal what you need. It confirms the specification, gets dealer quotes, compares real costs and prepares the agreement. You approve every step.</p>
          <ul className={s.authPoints}>
            <li>Hindi · मराठी · English · Hinglish</li>
            <li>Dealer quotes on WhatsApp</li>
            <li>GST and freight compared</li>
          </ul>
        </div>

        <section className={s.authForm} aria-label={title}>
          <h2>{title}</h2>
          <p className={s.muted}>{subtitle}</p>
          <form onSubmit={submit}>
            <label className={s.label} htmlFor="email">Email</label>
            <input id="email" className={s.input} type="email" autoComplete="email" placeholder="you@business.com" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={mode === 'confirm'} />
            {mode !== 'confirm' && (
              <>
                <label className={s.label} htmlFor="pw">Password</label>
                <input id="pw" className={s.input} type="password" autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'} placeholder={mode === 'signUp' ? 'Choose a password' : 'Your password'} required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
                {mode === 'signUp' && <p className={`${s.small} ${s.muted} ${s.authHint}`}>At least 8 characters with upper and lower case letters and a number.</p>}
              </>
            )}
            {mode === 'signUp' && (
              <label className={`${s.small} ${s.consent}`}>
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
                <input id="code" className={s.input} inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" required value={code} onChange={(e) => setCode(e.target.value.trim())} />
              </>
            )}
            <ErrorBox error={act.error} />
            <button className={`${s.btn} ${s.authBtn}`} disabled={act.busy}>{act.busy ? 'Please wait…' : mode === 'signUp' ? 'Create account' : mode === 'confirm' ? 'Verify and sign in' : 'Sign in'}</button>
          </form>
          <div className={s.authSwitch}>
            {mode === 'signIn'
              ? <>New to FindMyDeal? <button type="button" className={s.linkBtn} onClick={() => setMode('signUp')}>Create an account</button></>
              : mode === 'signUp'
                ? <>Already have an account? <button type="button" className={s.linkBtn} onClick={() => setMode('signIn')}>Sign in</button></>
                : <button type="button" className={s.linkBtn} onClick={() => setMode('signIn')}>Back to sign in</button>}
          </div>
        </section>
      </div>
    </div>
  );
}
