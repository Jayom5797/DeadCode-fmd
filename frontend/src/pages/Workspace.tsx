import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { navigate } from '../App';
import { setSpeakEnabled, speakEnabled } from '../voice';
import { ErrorBox, Modal, StepBoundary, Tag, useAction } from '../components';
import { inr } from '../format';
import { IconBack, IconNext, IconPin, IconPlus, IconShield } from '../icons';
import type { CaseView } from '../types';
import s from '../ui.module.css';
import { PurchaseCards } from './CasesPage';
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
  const [stepsOpen, setStepsOpen] = useState(false);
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
  /** Bottom Previous/Next: same rule as the step bar (only steps the purchase has reached), then back to the top. */
  const jump = (i: number): void => { setStep(i); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  return (
    <>
    <button className={s.backLink} onClick={() => navigate('/')}><IconBack />All purchases</button>
    <div className={s.ws}>
      <aside className={s.wsList} aria-label="Other purchases"><PurchaseList currentId={caseId} /></aside>
      <div className={s.wsMain}>
        {/* Phones: compact progress header; the full list opens in a bottom sheet. */}
        <div className={s.stepHead}>
          <div className={s.stepHeadTop}>
            <div>
              <div className={`${s.small} ${s.muted}`}>Step {cur + 1} of {STEPS.length}</div>
              <div className={s.stepHeadName}>{STEPS[cur]}</div>
            </div>
            <button className={`${s.btn} ${s.sec} ${s.sm}`} aria-haspopup="dialog" onClick={() => setStepsOpen(true)}>All steps</button>
          </div>
          <div className={s.progress} aria-hidden="true">
            {STEPS.map((name, i) => <span key={name} className={i < cur ? s.progDone : i === cur ? s.progCur : i <= max ? s.progOpen : ''} />)}
          </div>
        </div>
        {stepsOpen && (
          <Modal title="All steps" onClose={() => setStepsOpen(false)}>
            <ul className={s.sheetList}>
              {STEPS.map((name, i) => (
                <li key={name}>
                  <button className={`${s.sheetItem} ${i === cur ? s.sheetCur : ''}`} disabled={i > max} aria-current={i === cur ? 'step' : undefined} onClick={() => { setStepsOpen(false); jump(i); }}>
                    <span className={`${s.stepNum} ${i < cur ? s.sheetNumDone : ''}`}>{i < cur ? '✓' : i + 1}</span>
                    <span className={s.sheetName}>{name}</span>
                    <span className={s.small}>{i === cur ? 'You are here' : i > max ? 'Not reached yet' : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Modal>
        )}
        <nav className={s.stepper} aria-label="Purchase steps">
          {STEPS.map((name, i) => (
            <button key={name} ref={i === cur ? scrollIntoRow : undefined} className={`${s.step} ${i === cur ? s.stepCur : i < cur ? s.stepDone : ''}`} disabled={i > max} aria-current={i === cur ? 'step' : undefined} onClick={() => setStep(i)}>
              <span className={s.stepNum}>{i < cur ? '✓' : i + 1}</span>{name}
            </button>
          ))}
        </nav>
        {st.status === 'cancelled' && <div className={`${s.alert} ${s.alertWarn}`}>This purchase was cancelled: {st.cancelReason}</div>}
        <ErrorBox error={load.error} />
        <StepBoundary key={cur}><Body {...props} /></StepBoundary>
        <nav className={s.stepNav} aria-label="Previous or next step">
          <button className={`${s.btn} ${s.sec}`} disabled={cur === 0} onClick={() => jump(cur - 1)}>
            <IconBack />{cur > 0 ? <span>Previous<span className={s.stepNavName}>: {STEPS[cur - 1]}</span></span> : 'Previous'}
          </button>
          <span className={`${s.small} ${s.muted}`}>Step {cur + 1} of {STEPS.length}</span>
          <button className={s.btn} disabled={cur + 1 > max} title={cur + 1 > max && cur + 1 < STEPS.length ? 'Finish this step first' : undefined} onClick={() => jump(cur + 1)}>
            {cur + 1 < STEPS.length ? <span>Next<span className={s.stepNavName}>: {STEPS[cur + 1]}</span></span> : 'Next'}<IconNext />
          </button>
        </nav>
      </div>
      <aside className={s.wsSide}>
        <section className={s.panel} aria-label="Purchase summary">
          <div className={s.sumBody}>
            <div className={s.sumBlock}>
              <div className={s.eyebrow}>This purchase</div>
              <p className={s.sumTitle}>{st.buyer.businessName}</p>
              <div className={s.sumCity}><IconPin />{st.buyer.city}</div>
            </div>
            <div className={s.sumBlock}>
              <Tag kind={st.status === 'closed' ? 'ok' : st.status === 'cancelled' ? 'bad' : 'info'}>{st.status}</Tag>
              {st.lineOrder.length > 0 && (
                <ul className={s.sumItems}>
                  {st.lineOrder.map((id) => <li key={id}>{st.lines[id].quantity ?? '?'} × {st.lines[id].item.itemName}</li>)}
                </ul>
              )}
            </div>
            {st.approved && <div className={`${s.sumBlock} ${s.sumTotal}`}><span className={`${s.small} ${s.muted}`}>Approved total</span><strong>{inr(st.approved.totalPaise)}</strong></div>}
            <div className={s.sumTrust}><IconShield /><span>No order is placed and no money moves without your action.</span></div>
            <div className={s.sumActions}>
              {st.status !== 'closed' && st.status !== 'cancelled' && <CancelButton caseId={caseId} reload={reload} />}
              <DeleteButton caseId={caseId} />
              <SpeakToggle />
            </div>
          </div>
        </section>
      </aside>
    </div>
    </>
  );
}
/** Keeps the current step visible when the step bar scrolls sideways on small screens. */
const scrollIntoRow = (el: HTMLButtonElement | null): void => {
  const bar = el?.parentElement;
  if (el && bar && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = el.offsetLeft - (bar.clientWidth - el.offsetWidth) / 2;
};
function PurchaseList({ currentId }: { currentId: string }) {
  const [cases, setCases] = useState<{ caseId: string; openedAt: string }[] | null>(null);
  const load = useAction(async () => setCases(await api.get('/cases')));
  useEffect(() => { void load.run(); }, []);
  return (
    <>
      <div className={s.wsListHead}>
        <h2>My purchases</h2>
        <button className={`${s.btn} ${s.sm}`} onClick={() => navigate('/')}><IconPlus />New</button>
      </div>
      {load.error ? <p className={`${s.small} ${s.muted}`}>Could not load the list.</p>
        : cases === null ? <p className={`${s.small} ${s.muted}`}>Loading…</p>
          : <PurchaseCards cases={cases} currentId={currentId} />}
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
  return <label className={`${s.small} ${s.toggle}`}><input type="checkbox" checked={on} onChange={(e) => { setSpeakEnabled(e.target.checked); setOn(e.target.checked); }} /> Read questions aloud</label>;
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
