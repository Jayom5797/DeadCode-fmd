import { useEffect, useState } from 'react';
import { isSignedIn, signOut } from './auth';
import { AgreementPage } from './pages/AgreementPage';
import { CasesPage } from './pages/CasesPage';
import { SignInPage } from './pages/SignInPage';
import { WhatsAppPage } from './pages/WhatsAppPage';
import { Workspace } from './pages/Workspace';
import s from './ui.module.css';

/** Minimal history router: /, /cases/:id, /agreement/:token (public, for dealers). */
export function navigate(path: string): void {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function usePath(): string {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const on = (): void => setPath(window.location.pathname);
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  return path;
}

export function App() {
  const path = usePath();
  const [signedIn, setSignedIn] = useState(isSignedIn());
  const agreement = /^\/agreement\/([A-Za-z0-9_-]+)$/.exec(path);
  const caseMatch = /^\/cases\/([A-Za-z0-9_-]+)$/.exec(path);

  return (
    <div className={s.app}>
      <header className={s.topbar}>
        <a className={s.brand} href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }}>
          <span className={s.logo} aria-hidden="true">F</span>
          <span><strong>FindMyDeal</strong><span className={s.brandSub}>Procurement agent for small businesses</span></span>
        </a>
        {!agreement && signedIn && (
          <div className={s.topActions}>
            <button className={`${s.btn} ${s.ghost}`} onClick={() => navigate('/')}>My purchases</button>
            <button className={`${s.btn} ${s.ghost}`} onClick={() => navigate('/whatsapp')}>WhatsApp</button>
            <button className={`${s.btn} ${s.ghost}`} onClick={() => { signOut(); setSignedIn(false); navigate('/'); }}>Sign out</button>
          </div>
        )}
      </header>
      <main className={s.main} id="main">
        {agreement ? <AgreementPage token={agreement[1]} />
          : !signedIn ? <SignInPage onSignedIn={() => setSignedIn(true)} />
            : path === '/whatsapp' ? <WhatsAppPage />
            : caseMatch ? <Workspace caseId={caseMatch[1]} onSessionExpired={() => setSignedIn(false)} />
              : <CasesPage />}
      </main>
    </div>
  );
}
