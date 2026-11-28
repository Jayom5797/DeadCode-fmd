import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { navigate } from '../App';
import { setSpeakEnabled, speakEnabled } from '../voice';
import { ErrorBox, Tag, useAction } from '../components';
import { inr } from '../format';
import type { CaseView } from '../types';
import s from '../ui.module.css';
import { CloseStep } from './steps/CloseStep';
import { CompareStep } from './steps/CompareStep';
import { DealersStep } from './steps/DealersStep';
import { LedgerStep } from './steps/LedgerStep';
import { QuotesStep } from './steps/QuotesStep';
import { RequestStep } from './steps/RequestStep';
import { SpecsStep } from './steps/SpecsStep';

export const STEPS = ['Request', 'Specifications', 'Dealers', 'Quotes', 'Compare & approve', 'Agreement & payment', 'Deal record'] as const;

const MAX_STEP: Record<string, number> = { capturing: 0, clarifying: 1, sourcing: 3, deciding: 4, closing: 5, closed: 6, cancelled: 6 };
const START_STEP: Record<string, number> = { capturing: 0, clarifying: 1, sourcing: 2, deciding: 4, closing: 5, closed: 5, cancelled: 6 };

export interface StepProps {
  readonly view: CaseView;
  readonly caseId: string;
  readonly reload: () => Promise<void>;
  readonly goTo: (step: number) => void;
}

export function Workspace({ caseId, onSessionExpired }: { caseId: string; onSessionExpired: () => void }) {
  const [view, setView] = useState<CaseView | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const load = useAction(async () => {
    try {
      const v = await api.get<CaseView>(`/cases/${caseId}`);
      setView(v);
      setStep((cur) => cur ?? START_STEP[v.state.status]);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) onSessionExpired();
      throw e;
    }
  });
  useEffect(() => { void load.run(); }, [caseId]);
  const reload = async (): Promise<void> => { await load.run(); };

  if (!view) return <section className={s.panel}>{load.error ? <ErrorBox error={load.error} /> : <p className={s.muted}>Loading purchase…</p>}</section>;
  const st = view.state;
  const max = MAX_STEP[st.status];
  const cur = Math.min(step ?? 0, max);
  const props: StepProps = { view, caseId, reload, goTo: setStep };
  const body = [RequestStep, SpecsStep, DealersStep, QuotesStep, CompareStep, CloseStep, LedgerStep][cur];
  const Body = body;

  return (
    <>
      <nav className={s.stepper} aria-label="Purchase steps">
        {STEPS.map((name, i) => (
          <button key={name} className={`${s.step} ${i === cur ? s.stepCur : i < cur ? s.stepDone : ''}`} disabled={i > max} aria-current={i === cur ? 'step' : undefined} onClick={() => setStep(i)}>
            <span className={s.stepNum}>{i < cur ? '✓' : i + 1}</span>{name}
          </button>
        ))}
      </nav>
      <div style={{ height: 16 }} />
      <section className={s.panel} aria-label="Purchase summary">
        <div className={s.actions} style={{ marginTop: 0 }}>
          <strong>{st.buyer.businessName}</strong><span className={s.muted}>{st.buyer.city}</span>
          <Tag kind={st.status === 'closed' ? 'ok' : st.status === 'cancelled' ? 'bad' : 'info'}>{st.status}</Tag>
          {st.lineOrder.map((id) => <span key={id} className={s.small}>{st.lines[id].quantity ?? '?'} × {st.lines[id].item.itemName}</span>)}
          {st.approved && <span className={s.small}>Approved total <strong>{inr(st.approved.totalPaise)}</strong></span>}
          <span className={s.spacer} />
          <span className={`${s.small} ${s.muted}`}>No order is placed and no money moves without your action.</span>
          {st.status !== 'closed' && st.status !== 'cancelled' && <CancelButton caseId={caseId} reload={reload} />}
          <DeleteButton caseId={caseId} />
          <SpeakToggle />
        </div>
      </section>
      {st.status === 'cancelled' && <div className={`${s.alert} ${s.alertWarn}`}>This purchase was cancelled: {st.cancelReason}</div>}
      <ErrorBox error={load.error} />
      <Body {...props} />
    </>
  );
}

function DeleteButton({ caseId }: { caseId: string }) {
  const act = useAction(async () => {
    const typed = window.prompt('This permanently deletes this purchase, its messages, uploads and deal record. It cannot be undone. Type DELETE to confirm.');
    if (typed !== 'DELETE') return;
    await api.del(`/cases/${caseId}`, { confirm: 'DELETE' });
    navigate('/');
  });
  return <><button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => void act.run()} disabled={act.busy}>Delete data</button><ErrorBox error={act.error} /></>;
}

function SpeakToggle() {
  const [on, setOn] = useState(speakEnabled());
  if (!('speechSynthesis' in window)) return null;
  return <label className={s.small}><input type="checkbox" checked={on} onChange={(e) => { setSpeakEnabled(e.target.checked); setOn(e.target.checked); }} /> Read questions aloud</label>;
}

function CancelButton({ caseId, reload }: { caseId: string; reload: () => Promise<void> }) {
  const act = useAction(async () => {
    const reason = window.prompt('Why are you cancelling this purchase? Nothing has been ordered.');
    if (!reason) return;
    await api.post(`/cases/${caseId}/cancel`, { reason });
    await reload();
  });
  return <><button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => void act.run()} disabled={act.busy}>Cancel purchase</button><ErrorBox error={act.error} /></>;
}
