import { Component, ReactNode, useState } from 'react';
import { api, ApiError } from './api';
import logoFull from './assets/brand/logo.png';
import logoMark from './assets/brand/logo-mark.png';
import s from './ui.module.css';

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as Partial<ApiError> & { message?: string };
  const issues = (e.details as { issues?: { path: string; message: string }[] } | undefined)?.issues;
  const problems = (e.details as { problems?: string[] } | undefined)?.problems;
  return (
    <div className={`${s.alert} ${s.alertBad}`} role="alert">
      <strong>{e.message ?? 'Something went wrong'}</strong>
      {e.action && <div>{e.action}</div>}
      {issues && <ul>{issues.map((i) => <li key={i.path + i.message}>{i.path}: {i.message}</li>)}</ul>}
      {problems && <ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
    </div>
  );
}

/**
 * FindMyDeal logo. `compact` shows only the "fmd" mark (narrow icon rail); `onDark` puts it on a white tile so the
 * navy lettering stays readable on blue or dark backgrounds; `size` picks the height. Without `onClick` it is not a link.
 */
export function Brand({ compact = false, onDark = false, size = 'md', onClick }: { compact?: boolean; onDark?: boolean; size?: 'sm' | 'md' | 'lg'; onClick?: () => void }) {
  const img = compact
    ? <img className={s.brandMark} src={logoMark} width={423} height={160} alt="FindMyDeal" />
    : <img className={`${s.brandLogo} ${s[`brand_${size}`]}`} src={logoFull} width={438} height={240} alt="FindMyDeal" />;
  const cls = `${s.brand} ${onDark ? s.brandOnDark : ''}`;
  if (!onClick) return <span className={cls}>{img}</span>;
  return <a className={cls} href="/" onClick={(e) => { e.preventDefault(); onClick(); }}>{img}</a>;
}
/** Decorative wave lines at the bottom of hero sections. */
export function Waves() {
  return (
    <svg className={s.waves} viewBox="0 0 1200 120" preserveAspectRatio="none" fill="none" stroke="#fff" strokeWidth="1.2" aria-hidden="true">
      <path d="M0 70 C 200 20, 400 110, 600 60 S 1000 20, 1200 70" />
      <path d="M0 90 C 250 50, 450 120, 700 80 S 1050 50, 1200 95" opacity=".6" />
    </svg>
  );
}
/** Catches a rendering error in one step so the rest of the page stays usable instead of going blank. */
export class StepBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error): { error: Error } { return { error }; }
  componentDidCatch(error: Error): void { console.error('Step failed to render', error); }
  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <section className={s.panel}>
        <div className={`${s.alert} ${s.alertBad}`} role="alert">
          <strong>This step could not be shown.</strong>
          <div>Reload the page. If it happens again, the app may be out of date with the server: pull the latest code.</div>
          <div className={s.mono}>{this.state.error.message}</div>
        </div>
        <div className={s.actions}><button className={s.btn} onClick={() => window.location.reload()}>Reload page</button></div>
      </section>
    );
  }
}
export function Tag({ kind, children }: { kind: 'ok' | 'warn' | 'bad' | 'info' | 'gray'; children: ReactNode }) {
  return <span className={`${s.tag} ${s[kind]}`}>{children}</span>;
}

export function StatusTag({ status }: { status: 'confirmed' | 'needsConfirmation' | 'missing' }) {
  if (status === 'confirmed') return <Tag kind="ok">Confirmed</Tag>;
  if (status === 'needsConfirmation') return <Tag kind="warn">Needs confirmation</Tag>;
  return <Tag kind="bad">Missing</Tag>;
}

/** Runs an async action with busy state and an error slot. */
export function useAction<A extends unknown[], R>(fn: (...a: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (...a: A): Promise<R | undefined> => {
    setBusy(true); setError(null);
    try { return await fn(...a); } catch (e) { setError(e); return undefined; } finally { setBusy(false); }
  };
  return { run, busy, error, setError };
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className={s.modalBackdrop} role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        <div className={s.actions}><button className={`${s.btn} ${s.sec}`} onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

/** Opens one evidence item (transcript, web source, bill, dealer message, call, agreement). */
export function EvidenceButton({ caseId, evidenceId, label }: { caseId: string; evidenceId: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ evidence: { title: string; kind: string; at: string; url?: string; sha256?: string; mimeType?: string }; text: string | null; base64: string | null } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const show = async (): Promise<void> => {
    setOpen(true);
    if (!data) { try { setData(await api.get(`/cases/${caseId}/evidence/${evidenceId}`)); } catch (e) { setError(e); } }
  };
  return (
    <>
      <button className={s.evBtn} onClick={show} title="View evidence">{label ?? 'Source'}</button>
      {open && (
        <Modal title={data?.evidence.title ?? 'Evidence'} onClose={() => setOpen(false)}>
          <ErrorBox error={error} />
          {!data && !error && <p className={s.muted}>Loading…</p>}
          {data && (
            <>
              <p className={s.small}>
                <Tag kind="gray">{data.evidence.kind}</Tag> {new Date(data.evidence.at).toLocaleString('en-IN')}
                {data.evidence.url && <> · <a href={data.evidence.url} target="_blank" rel="noreferrer noopener">Open source page</a></>}
              </p>
              {data.text !== null && <div className={s.doc}>{data.text}</div>}
              {data.base64 && data.evidence.mimeType?.startsWith('image/') && <img alt={data.evidence.title} style={{ maxWidth: '100%' }} src={`data:${data.evidence.mimeType};base64,${data.base64}`} />}
              {data.base64 && data.evidence.mimeType === 'application/pdf' && <p>PDF stored. <a download="evidence.pdf" href={`data:application/pdf;base64,${data.base64}`}>Download</a></p>}
              {data.evidence.sha256 && <p className={`${s.mono} ${s.muted}`}>SHA-256 {data.evidence.sha256}</p>}
            </>
          )}
        </Modal>
      )}
    </>
  );
}
