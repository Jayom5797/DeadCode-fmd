import { useEffect, useState } from 'react';
import { api } from '../../api';
import { ErrorBox, EvidenceButton, Tag, useAction } from '../../components';
import { when } from '../../format';
import type { LedgerView } from '../../types';
import s from '../../ui.module.css';
import type { StepProps } from '../Workspace';

/** Plain-language names for ledger entry types. */
const LABEL: Record<string, string> = {
  'case.opened': 'Purchase started', 'evidence.added': 'Evidence stored', 'request.captured': 'Request recorded', 'items.extracted': 'Items identified',
  'checklist.researched': 'Specifications researched', 'observation.added': 'Value found in upload', 'item.updated': 'Quantity / HSN set', 'spec.confirmed': 'Specification confirmed',
  'requirement.confirmed': 'Requirement confirmed', 'dealer.added': 'Dealer added', 'dealer.removed': 'Dealer removed', 'mandate.set': 'Negotiation limits set',
  'outreach.approved': 'Outreach approved', 'outreach.sent': 'Quote request sent', 'outreach.failed': 'Quote request failed', 'dealer.replied': 'Dealer replied',
  'quote.recorded': 'Quote recorded', 'quote.followup': 'Missing terms noted', 'claims.recorded': 'Call statements recorded', 'confirmation.requested': 'Written confirmation requested',
  'counter.sent': 'Counter-offer sent', 'followup.sent': 'Follow-up sent', 'payee.recorded': 'Dealer UPI ID recorded', 'claim.resolved': 'Conflict resolved by buyer',
  'offer.selected': 'Offer selected', 'deal.approved': 'Deal approved by buyer', 'agreement.issued': 'Agreement issued', 'agreement.otpissued': 'Acceptance OTP sent',
  'agreement.otpfailed': 'Wrong OTP entered', 'agreement.accepted': 'Agreement accepted by dealer', 'payment.linkcreated': 'Payment link created', 'llm.used': 'AI used', 'case.cancelled': 'Purchase cancelled',
};

export function LedgerStep({ caseId }: StepProps) {
  const [ledger, setLedger] = useState<LedgerView | null>(null);
  const [showSystem, setShowSystem] = useState(false);
  const load = useAction(async () => setLedger(await api.get<LedgerView>(`/cases/${caseId}/ledger`)));
  useEffect(() => { void load.run(); }, [caseId]);
  const entries = ledger?.entries.filter((e) => showSystem || (e.type !== 'evidence.added' && e.type !== 'llm.used')) ?? [];

  const download = (): void => {
    const blob = new Blob([JSON.stringify(ledger, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `findmydeal-${caseId}-ledger.json`; a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className={s.panel}>
      <div className={s.eyebrow}>Step 7 · Deal record</div>
      <h1>Every step, with its evidence</h1>
      <ErrorBox error={load.error} />
      {ledger && (
        <>
          {ledger.verification.valid
            ? <div className={`${s.alert} ${s.alertOk}`}>Record verified: {ledger.verification.length} entries, each linked to the previous by a SHA-256 hash. Any later edit would break the chain.</div>
            : <div className={`${s.alert} ${s.alertBad}`}>Record failed verification at entry {ledger.verification.brokenAtSeq} ({ledger.verification.reason}). It may have been altered.</div>}
          <div className={s.actions}>
            <label className={s.small}><input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} /> Show technical entries</label>
            <span className={s.spacer} />
            <button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => void load.run()}>Verify again</button>
            <button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={download}>Download record (JSON)</button>
          </div>
          <div className={`${s.tblWrap} ${s.cardsWrap} ${s.timeline}`}>
            <table className={s.tbl}>
              <thead><tr><th>#</th><th>When</th><th>What happened</th><th>By</th><th>Evidence</th></tr></thead>
              <tbody>
                {entries.map((e) => {
                  const actor = (e.payload as { actor: { kind: string } }).actor.kind;
                  return (
                    <tr key={e.seq}>
                      <td className={`${s.cellInline} ${s.muted}`}>{e.seq}</td><td className={`${s.small} ${s.cellInline} ${s.muted}`}>{when(e.at)}</td>
                      <td className={s.timelineWhat}>{LABEL[e.type] ?? e.type}<div className={`${s.mono} ${s.muted}`}>{e.hash.slice(0, 16)}…</div></td>
                      <td className={s.cellInline}><Tag kind={actor === 'buyer' ? 'info' : actor === 'dealer' ? 'ok' : 'gray'}>{actor === 'buyer' ? 'You' : actor === 'dealer' ? 'Dealer' : 'FindMyDeal'}</Tag></td>
                      <td className={s.cellInline}>{e.evidenceIds.map((id) => <EvidenceButton key={id} caseId={caseId} evidenceId={id} label="Open" />)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
