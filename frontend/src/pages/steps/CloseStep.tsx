import { useState } from 'react';
import { api } from '../../api';
import { ErrorBox, EvidenceButton, Tag, useAction } from '../../components';
import { inr } from '../../format';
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

  return (
    <section className={s.panel}>
      <div className={s.eyebrow}>Step 6 · Agreement & payment</div>
      <h1>Close the deal with {q.dealer.name}</h1>
      <p>Approved total <strong>{inr(st.approved.totalPaise)}</strong> · delivery {q.deliveryDays} days · {q.payment.advancePercent}% advance.</p>

      <h2>1. Purchase agreement</h2>
      {!a ? (
        <>
          <p className={s.muted}>The agreement lists the confirmed specification, quantities, rates, GST, freight, delivery and payment. The dealer accepts it with an OTP on their WhatsApp.</p>
          <label><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} /> Send the link to {q.dealer.name} on WhatsApp</label>
          <div className={s.actions}><button className={s.btn} disabled={issue.busy} onClick={() => void issue.run()}>{issue.busy ? 'Preparing…' : 'Create agreement'}</button></div>
        </>
      ) : (
        <>
          <p>
            Agreement <span className={s.mono}>{a.agreementId}</span> <EvidenceButton caseId={caseId} evidenceId={a.evidenceId} label="Read" />{' '}
            {a.acceptedEvidenceId ? <><Tag kind="ok">Accepted by dealer</Tag> <EvidenceButton caseId={caseId} evidenceId={a.acceptedEvidenceId} label="Acceptance record" /></> : <Tag kind="warn">Waiting for dealer</Tag>}
          </p>
          <p className={`${s.mono} ${s.muted}`}>SHA-256 {a.sha256}</p>
        </>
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

      <h2 style={{ marginTop: 20 }}>2. Advance payment</h2>
      {st.payment ? (
        <div className={`${s.alert} ${s.alertOk}`}>
          UPI payment link for {inr(st.payment.amountPaise)} to <strong>{st.payment.payeeUpiId}</strong>. Opens in Paytm or any UPI app on your phone. Check the payee name in your UPI app before paying.
          <div className={s.actions}><a className={s.btn} href={st.payment.upiLink}>Pay {inr(st.payment.amountPaise)} with UPI</a></div>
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
