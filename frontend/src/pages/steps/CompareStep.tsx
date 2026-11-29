import { api } from '../../api';
import { ErrorBox, EvidenceButton, Tag, useAction } from '../../components';
import { days, inr } from '../../format';
import type { Quote } from '../../types';
import s from '../../ui.module.css';
import type { StepProps } from '../Workspace';

const BLOCKER_TEXT: Record<string, string> = {
  notConfirmedInWriting: 'Quote not confirmed in writing by the dealer',
  freightUnknown: 'Freight not known',
  unresolvedConflict: 'What the dealer said on the call differs from the written quote',
};

const fmtClaim = (field: string, v: unknown): string => {
  if (v === null || v === undefined) return 'not stated';
  if (field === 'unitPrice') return inr(v as number);
  if (field === 'deliveryDays') return days(v as number);
  if (field === 'freight') { const f = v as { kind: string; amountPaise?: number }; return f.kind === 'included' ? 'included' : f.kind === 'unknown' ? 'unknown' : inr(f.amountPaise ?? 0); }
  if (field === 'payment') { const p = v as { advancePercent: number; balanceDue: string }; return `${p.advancePercent}% advance, balance ${p.balanceDue}`; }
  return JSON.stringify(v);
};

export function CompareStep({ view, caseId, reload, goTo }: StepProps) {
  const st = view.state;
  const ev = view.evaluation;
  const act = useAction(async (fn: () => Promise<unknown>) => { await fn(); await reload(); });
  if (!ev || !st.requirement) return <section className={s.panel}><div className={s.empty}>No quotes yet. <button className={`${s.btn} ${s.sm}`} onClick={() => goTo(3)}>Go to quotes</button></div></section>;
  const req = st.requirement;
  const rec = ev.recommendation;
  const quotes: Quote[] = rec.evaluations.map((e) => st.quotes.find((q) => q.quoteId === e.quoteId)!);
  const best = rec.evaluations.find((e) => e.quoteId === rec.recommendedQuoteId);
  const cheapest = rec.evaluations.find((e) => e.quoteId === rec.cheapestQuoteId);
  const name = (quoteId: string | null): string => st.quotes.find((q) => q.quoteId === quoteId)?.dealer.name ?? '';
  const editable = st.status === 'deciding';
  const selected = st.selectedQuoteId;

  return (
    <>
      <section className={s.panel}>
        <div className={s.eyebrow}>Step 5 · Compare & approve</div>
        <h1>Compare the true landed cost</h1>
        {best ? (
          <div className={s.rec} role="note">
            <div className={s.eyebrow} style={{ color: 'var(--ok)' }}>Recommended</div>
            <p style={{ margin: 0 }}>
              <strong>{name(best.quoteId)}</strong>: total {inr(best.cost!.totalPaise)}, spec match {best.specMatchPercent}%, score {best.score!.total.toFixed(0)}/100.
              {cheapest && cheapest.quoteId !== best.quoteId && <> {name(cheapest.quoteId)} is {inr(best.cost!.totalPaise - cheapest.cost!.totalPaise)} cheaper{rec.excluded.find((x) => x.quoteId === cheapest.quoteId) ? ' but does not match your specification' : ' but scores lower on specification or delivery'}, so the lowest price is not the best value.</>}
            </p>
          </div>
        ) : <div className={`${s.alert} ${s.alertWarn}`}>No quote can be recommended yet: every quote either does not match the specification or is missing terms.</div>}
        <div className={`${s.tblWrap} ${s.pinFirst}`}>
          <table className={s.tbl}>
            <thead><tr><th>Criteria</th>{rec.evaluations.map((e) => <th key={e.quoteId} className={e.quoteId === rec.recommendedQuoteId ? s.best : ''}>{name(e.quoteId)}<br />{e.quoteId === rec.recommendedQuoteId && <Tag kind="ok">Recommended</Tag>} {e.quoteId === rec.cheapestQuoteId && <Tag kind="gray">Lowest price</Tag>}</th>)}</tr></thead>
            <tbody>
              <tr><th scope="row">Spec match</th>{rec.evaluations.map((e) => <td key={e.quoteId}><strong>{e.specMatchPercent}%</strong> <Tag kind={e.conformance === 'conforming' ? 'ok' : e.conformance === 'needsConfirmation' ? 'warn' : 'bad'}>{e.conformance === 'conforming' ? 'matches' : e.conformance === 'needsConfirmation' ? 'some details not stated' : 'does not match'}</Tag>
                <div className={s.small}>{e.specs.flatMap((l) => l.results.filter((r) => r.result !== 'match').map((r) => <div key={l.lineId + r.key}>{r.label}: {r.result === 'unstated' ? 'not stated' : `${r.offered} (you need ${r.required})`}</div>))}</div></td>)}</tr>
              {req.lines.map((l) => <tr key={l.lineId}><th scope="row">{l.itemName}</th>{rec.evaluations.map((e) => { const c = e.cost?.lines.find((x) => x.lineId === l.lineId); return <td key={e.quoteId} className={s.num}>{c ? <>{c.quantity} × {inr(c.unitPaise)}<br /><strong>{inr(c.taxablePaise)}</strong></> : '—'}</td>; })}</tr>)}
              <tr><th scope="row">Freight</th>{rec.evaluations.map((e) => <td key={e.quoteId} className={s.num}>{e.cost ? <>{inr(e.cost.freightPaise)}{e.cost.freightIsEstimate && <><br /><Tag kind="warn">estimate</Tag><div className={s.small}>{ev.freightEstimates[e.quoteId]?.basis}</div></>}</> : '—'}</td>)}</tr>
              <tr><th scope="row">GST</th>{rec.evaluations.map((e) => <td key={e.quoteId} className={s.num}>{e.cost ? <>{inr(e.cost.gst.total)}<div className={s.small}>{e.cost.supplyType === 'intraState' ? 'CGST + SGST' : 'IGST'}</div></> : '—'}</td>)}</tr>
              <tr className={s.total}><th scope="row">Total landed cost</th>{rec.evaluations.map((e) => <td key={e.quoteId} className={s.num}>{e.cost ? inr(e.cost.totalPaise) : <Tag kind="bad">{e.notComparableReason?.message ?? 'not comparable'}</Tag>}{!e.cost && ev.freightEstimateErrors[e.quoteId] && <div className={s.small}>{ev.freightEstimateErrors[e.quoteId]}</div>}</td>)}</tr>
              <tr><th scope="row">Delivery</th>{quotes.map((q) => <td key={q.quoteId}>{days(q.deliveryDays)}</td>)}</tr>
              <tr><th scope="row">Payment</th>{quotes.map((q) => <td key={q.quoteId}>{q.payment.advancePercent}% advance</td>)}</tr>
              <tr><th scope="row">Score</th>{rec.evaluations.map((e) => <td key={e.quoteId}>{e.score ? <>{e.score.total.toFixed(0)}/100<div className={s.small}>cost {e.score.cost.toFixed(0)}/50 · spec {e.score.spec.toFixed(0)}/30 · delivery {e.score.delivery.toFixed(0)}/20</div></> : '—'}</td>)}</tr>
              <tr><th scope="row">Ready to approve</th>{rec.evaluations.map((e) => <td key={e.quoteId}>{ev.blockers[e.quoteId].length ? ev.blockers[e.quoteId].map((b, i) => <div key={i}><Tag kind="bad">{BLOCKER_TEXT[b.kind]}</Tag></div>) : <Tag kind="ok">Yes</Tag>}</td>)}</tr>
              {editable && <tr><th scope="row" />{rec.evaluations.map((e) => <td key={e.quoteId}>{selected === e.quoteId ? <Tag kind="info">Selected</Tag> : <button className={`${s.btn} ${e.quoteId === rec.recommendedQuoteId ? '' : s.sec} ${s.sm}`} disabled={act.busy || rec.excluded.some((x) => x.quoteId === e.quoteId && x.reasons.includes('notComparable'))} onClick={() => void act.run(() => api.post(`/cases/${caseId}/select`, { quoteId: e.quoteId }))}>Select</button>}</td>)}</tr>}
            </tbody>
          </table>
        </div>
        <p className={`${s.small} ${s.muted}`}>Score weights: landed cost 50, specification match 30, delivery 20. A quote that does not match your specification is never recommended.</p>
        <ErrorBox error={act.error} />
      </section>

      {selected && (
        <CommitmentCheck view={view} caseId={caseId} quoteId={selected} editable={editable} onAct={act.run} busy={act.busy} />
      )}
      {st.approved && <div className={s.actions}><span className={s.spacer} /><button className={s.btn} onClick={() => goTo(5)}>Go to agreement</button></div>}
    </>
  );
}

function CommitmentCheck({ view, caseId, quoteId, editable, onAct, busy }: { view: StepProps['view']; caseId: string; quoteId: string; editable: boolean; onAct: (fn: () => Promise<unknown>) => Promise<unknown>; busy: boolean }) {
  const ev = view.evaluation!;
  const st = view.state;
  const checks = ev.claimChecks[quoteId] ?? [];
  const blockers = ev.blockers[quoteId] ?? [];
  const q = st.quotes.find((x) => x.quoteId === quoteId)!;
  const claims = st.claims;
  return (
    <section className={s.panel}>
      <h2>Commitment check: {q.dealer.name}</h2>
      <p className={s.muted}>What the dealer said on calls is compared with the written quote. You cannot approve while they differ.</p>
      {checks.length ? (
        <div className={`${s.tblWrap} ${s.cardsWrap}`}>
          <table className={s.tbl}>
            <thead><tr><th>Term</th><th>Said on call</th><th>Written quote</th><th>Result</th></tr></thead>
            <tbody>
              {checks.map((c) => {
                const claim = claims.find((x) => x.claimId === c.claimId);
                const resolved = st.resolvedClaimIds.includes(c.claimId);
                return (
                  <tr key={c.claimId} className={c.status === 'conflict' && !resolved ? s.rowBad : ''}>
                    <th scope="row">{c.field}{c.lineId ? ` (${st.requirement!.lines.find((l) => l.lineId === c.lineId)?.itemName})` : ''}</th>
                    <td data-label="Said on call">{fmtClaim(c.field, c.claimed)} {claim && <EvidenceButton caseId={caseId} evidenceId={claim.source.evidenceId} label="Call" />}</td>
                    <td data-label="Written quote">{fmtClaim(c.field, c.quoted)} {q.evidenceIds.slice(-1).map((id) => <EvidenceButton key={id} caseId={caseId} evidenceId={id} label="Quote" />)}</td>
                    <td data-label="Result">{c.status === 'consistent' ? <Tag kind="ok">Matches</Tag> : resolved ? <Tag kind="ok">You accepted the written quote</Tag> : (
                      <>
                        <Tag kind="bad">Differs</Tag>{' '}
                        {editable && <button className={`${s.btn} ${s.sm}`} disabled={busy} onClick={() => void onAct(() => api.post(`/cases/${caseId}/claims/${c.claimId}/resolve`))}>Accept written quote</button>}
                        <div className={s.small}>Or ask the dealer to send a corrected quote; it will replace this one.</div>
                      </>
                    )}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className={s.small}>No call record for this dealer, so there is nothing to compare.</p>}
      {blockers.filter((b) => b.kind !== 'unresolvedConflict').map((b, i) => <div key={i} className={`${s.alert} ${s.alertWarn}`}>{BLOCKER_TEXT[b.kind]}</div>)}
      {editable && (
        <div className={s.actions}>
          <span className={s.spacer} />
          <button className={s.btn} disabled={busy || blockers.length > 0} onClick={() => { if (window.confirm(`Approve the deal with ${q.dealer.name}? This does not place an order or pay anything; it lets you send the agreement.`)) void onAct(() => api.post(`/cases/${caseId}/approve`, { quoteId })); }}>Approve this deal</button>
        </div>
      )}
    </section>
  );
}
