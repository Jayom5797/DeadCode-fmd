import { ReactNode, useState } from 'react';
import { api, ApiError } from './api';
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
