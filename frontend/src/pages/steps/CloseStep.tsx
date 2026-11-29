import { useState } from 'react';
import { api } from '../../api';
import { ErrorBox, EvidenceButton, Tag, useAction } from '../../components';
import { days, inr } from '../../format';
import s from '../../ui.module.css';
import type { StepProps } from '../Workspace';

export function CloseStep({ view, caseId, reload, goTo }: StepProps) {
  const st = view.state;
  const [issued, setIssued] = useState<{ link: string; sent: boolean; sendError: string | null } | null>(null);
  const [send, setSend] = useState(true);
  const issue = useAction(async () => { setIssued(await api.post(`/cases/${caseId}/agreement`, { send })); await reload(); });
  const pay = useAction(async () => { await api.post(`/cases/${caseId}/payment`); await reload(); });
  const [copied, setCopied] = useState(false);

  if (!st.approved) return <section className={s.panel}><div className={s.empty}>Approve a deal first. <button className={`${s.btn} ${s.sm}`} onClick={() => goTo(4)}>Go to compare</button></div></section>;
  const q = st.quotes.find((x) => x.quoteId === st.approved!.quoteId)!;
  const a = st.agreement;
  const payee = st.payees[q.dealer.dealerId];

  const advancePaise = st.payment?.amountPaise ?? Math.round(st.approved.totalPaise * q.payment.advancePercent / 100);
  return (
    <section className={s.panel}>
      <div className={s.eyebrow}>Step 6 · Agreement & payment</div>
      <h1>Close the deal with {q.dealer.name}</h1>
      <dl className={s.stats}>
        <div className={`${s.stat} ${s.statMain}`}><dt>Approved total</dt><dd>{inr(st.approved.totalPaise)}</dd></div>
        <div className={s.stat}><dt>Delivery</dt><dd>{days(q.deliveryDays)}</dd></div>
        <div className={s.stat}><dt>Advance</dt><dd>{q.payment.advancePercent}%<span className={s.statSub}>{inr(advancePaise)}{st.payment ? '' : ' (estimate)'}</span></dd></div>
      </dl>

      <div className={s.secHead}>
        <span className={s.secNum} aria-hidden="true">1</span>
        <h2>Purchase agreement</h2>
        <span className={s.spacer} />
        {a && (a.acceptedEvidenceId ? <Tag kind="ok">Accepted by dealer</Tag> : <Tag kind="warn">Waiting for dealer</Tag>)}
      </div>
      {!a ? (
        <>
          <p className={s.muted}>The agreement lists the confirmed specification, quantities, rates, GST, freight, delivery and payment. The dealer accepts it with an OTP on their WhatsApp.</p>
          <label><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} /> Send the link to {q.dealer.name} on WhatsApp</label>
          <div className={s.actions}><button className={s.btn} disabled={issue.busy} onClick={() => void issue.run()}>{issue.busy ? 'Preparing…' : 'Create agreement'}</button></div>
        </>
      ) : (
        <div className={s.docRow}>
          <div className={s.docRowMain}>
            <span className={`${s.small} ${s.muted}`}>Agreement ID</span>
            <span className={s.idText}>{a.agreementId}</span>
          </div>
          <div className={s.docRowActions}>
            <EvidenceButton caseId={caseId} evidenceId={a.evidenceId} label="Read agreement" />
            {a.acceptedEvidenceId && <EvidenceButton caseId={caseId} evidenceId={a.acceptedEvidenceId} label="Acceptance record" />}
          </div>
          <details className={s.fingerprint}>
            <summary>Document fingerprint (SHA-256)</summary>
            <span className={s.mono}>{a.sha256}</span>
          </details>
        </div>
      )}
      {issued && (
        <div className={`${s.alert} ${issued.sent ? s.alertOk : s.alertWarn}`}>
          {issued.sent ? 'Link sent to the dealer on WhatsApp.' : `Not sent automatically${issued.sendError ? `: ${issued.sendError}` : ''}. Share this link with the dealer yourself:`}
          <div className={s.actions}>
            <input className={s.input} readOnly value={issued.link} onFocus={(e) => e.target.select()} />
            <button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => { void navigator.clipboard.writeText(issued.link).then(() => setCopied(true)); }}>{copied ? 'Copied' : 'Copy link'}</button>
            <a className={`${s.btn} ${s.sec} ${s.sm}`} href={`https://wa.me/${q.dealer.dealerId && st.dealers[q.dealer.dealerId].phoneE164?.replace('+', '')}?text=${encodeURIComponent(`Please review and accept our purchase agreement: ${issued.link}`)}`} target="_blank" rel="noreferrer noopener">Open in WhatsApp</a>
          </div>
        </div>
      )}
      {a && !a.acceptedEvidenceId && !issued && <p className={`${s.small} ${s.muted}`}>The dealer link is only shown once when created. If the dealer lost it, ask them to check the WhatsApp message.</p>}
      <ErrorBox error={issue.error} />

      <div className={s.secHead}>
        <span className={s.secNum} aria-hidden="true">2</span>
        <h2>Advance payment</h2>
        <span className={s.spacer} />
        {st.payment && <Tag kind="info">Link ready</Tag>}
      </div>
      {st.payment ? (
        <div className={s.payCard}>
          <div className={s.payTop}>
            <div>
              <div className={`${s.small} ${s.muted}`}>Pay to</div>
              <div className={s.idText}>{st.payment.payeeUpiId}</div>
            </div>
            <div className={s.payAmount}>{inr(st.payment.amountPaise)}</div>
          </div>
          <p className={`${s.small} ${s.muted}`}>Opens in Paytm or any UPI app on your phone. Check the payee name in your UPI app before paying.</p>
          <a className={`${s.btn} ${s.payBtn}`} href={st.payment.upiLink}>Pay {inr(st.payment.amountPaise)} with UPI</a>
        </div>
      ) : (
        <>
          <p className={s.muted}>Money goes directly from you to the dealer's UPI ID. FindMyDeal never holds your money.</p>
          {!payee && <div className={`${s.alert} ${s.alertWarn}`}>The dealer has not shared a UPI ID in writing yet. Ask them to send it on WhatsApp, then add their message on the Quotes step.</div>}
          {payee && <p className={s.small}>Dealer's UPI ID: <strong>{payee.upiId}</strong> <EvidenceButton caseId={caseId} evidenceId={payee.evidenceId} label="From their message" /></p>}
          <div className={s.actions}><button className={s.btn} disabled={pay.busy || st.status !== 'closed' || !payee} onClick={() => void pay.run()}>Create UPI payment link</button>{st.status !== 'closed' && <span className={`${s.small} ${s.muted}`}>Available after the dealer accepts the agreement.</span>}</div>
          <ErrorBox error={pay.error} />
        </>
      )}
      <div className={s.actions}><span className={s.spacer} /><button className={`${s.btn} ${s.sec}`} onClick={() => goTo(6)}>View the deal record</button></div>
    </section>
  );
}
