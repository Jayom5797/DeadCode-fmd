import { useEffect, useState } from 'react';
import { api, toBase64 } from '../../api';
import { navigate } from '../../App';
import { ErrorBox, EvidenceButton, Tag, useAction } from '../../components';
import { inr } from '../../format';
import type { CaseDealer, Quote } from '../../types';
import s from '../../ui.module.css';
import type { StepProps } from '../Workspace';

interface Preview { dealerId: string; text: string }
interface PlanItem { lineId: string; dealerPricePaise: number; action: { kind: 'accept' | 'counter' | 'walkAway'; pricePaise?: number; round?: number; reason?: string } }

export function QuotesStep({ view, caseId, reload, goTo }: StepProps) {
  const st = view.state;
  const editable = st.status === 'sourcing' || st.status === 'deciding';
  const [preview, setPreview] = useState<Preview[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const loadPreview = useAction(async () => setPreview(await api.get<Preview[]>(`/cases/${caseId}/outreach/preview`)));
  useEffect(() => { if (st.requirement) void loadPreview.run(); }, [caseId]);
  const approve = useAction(async () => { await api.post(`/cases/${caseId}/outreach/approve`, { dealerIds: [...chosen] }); setChosen(new Set()); await reload(); });

  if (!st.requirement) return <section className={s.panel}><div className={s.empty}>Confirm the specification first.</div></section>;
  const dealers = Object.values(st.dealers);
  const notContacted = dealers.filter((d) => !st.outreach[d.dealerId] && d.phoneE164);

  return (
    <>
      <section className={s.panel}>
        <div className={s.eyebrow}>Step 4 · Quotes</div>
        <h1>Request and collect quotes</h1>
        {!st.mandate && <div className={`${s.alert} ${s.alertWarn}`}>Set your target and walk-away prices first. <button className={`${s.btn} ${s.sm}`} onClick={() => goTo(2)}>Set limits</button></div>}
        {editable && !!notContacted.length && st.mandate && (
          <div className={s.ask}>
            <h3>Send a quote request on WhatsApp</h3>
            <p className={s.muted}>Each selected dealer receives this message from your linked WhatsApp (<a href="/whatsapp" onClick={(e) => { e.preventDefault(); navigate('/whatsapp'); }}>WhatsApp settings</a>). Nothing is sent until you press Send. Up to 5 dealers per send.</p>
            {preview?.[0] && <div className={s.doc}>{preview[0].text}</div>}
            <div className={s.chips}>
              {notContacted.map((d) => (
                <label key={d.dealerId} className={`${s.chip} ${chosen.has(d.dealerId) ? s.chipOn : ''}`}>
                  <input type="checkbox" hidden checked={chosen.has(d.dealerId)} onChange={(e) => { const n = new Set(chosen); if (e.target.checked) n.add(d.dealerId); else n.delete(d.dealerId); setChosen(n); }} />{d.name}
                </label>
              ))}
            </div>
            <div className={s.actions}><button className={s.btn} disabled={!chosen.size || approve.busy} onClick={() => void approve.run()}>{approve.busy ? 'Sending…' : `Send to ${chosen.size} dealer(s)`}</button></div>
            <ErrorBox error={approve.error} />
          </div>
        )}
        <ErrorBox error={loadPreview.error} />
        <p className={`${s.small} ${s.muted}`}>Dealer replies on WhatsApp are read automatically. If a dealer replies elsewhere, forward or paste their message below.</p>
      </section>
      {dealers.map((d) => <DealerCard key={d.dealerId} dealer={d} view={view} caseId={caseId} reload={reload} editable={editable} />)}
      {!!st.quotes.length && <div className={s.actions}><span className={s.spacer} /><button className={s.btn} onClick={() => goTo(4)}>Compare quotes</button></div>}
    </>
  );
}

function DealerCard({ dealer, view, caseId, reload, editable }: { dealer: CaseDealer; view: StepProps['view']; caseId: string; reload: () => Promise<void>; editable: boolean }) {
  const st = view.state;
  const o = st.outreach[dealer.dealerId];
  const quotes = st.quotes.filter((q) => q.dealer.dealerId === dealer.dealerId);
  const latest: Quote | undefined = quotes[quotes.length - 1];
  const followup = st.followups[dealer.dealerId];
  const pendingConf = st.confirmations[dealer.dealerId];
  const req = st.requirement!;
  const messages = Object.values(st.evidence).filter((e) => e.dealerId === dealer.dealerId).sort((a, b) => a.at.localeCompare(b.at));

  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [callText, setCallText] = useState('');
  const [plan, setPlan] = useState<PlanItem[] | null>(null);
  const act = useAction(async (fn: () => Promise<unknown>) => { await fn(); await reload(); });
  const ingest = (): void => void act.run(async () => {
    const attachment = file ? { fileBase64: toBase64(await file.arrayBuffer()), mimeType: file.type, filename: file.name } : null;
    await api.post(`/cases/${caseId}/dealers/${dealer.dealerId}/messages`, { text: text.trim() || null, attachment });
    setText(''); setFile(null);
  });
  const loadPlan = useAction(async () => setPlan(await api.get<PlanItem[]>(`/cases/${caseId}/dealers/${dealer.dealerId}/negotiation`)));

  return (
    <section className={s.panel}>
      <div className={s.actions} style={{ marginTop: 0 }}>
        <h2 style={{ margin: 0 }}>{dealer.name}</h2>
        <span className={s.muted}>{dealer.city}</span>
        {o ? <Tag kind={o.status === 'failed' ? 'bad' : o.status === 'replied' ? 'ok' : 'info'}>{o.status === 'sent' ? 'Request sent' : o.status === 'failed' ? 'Sending failed' : o.status === 'replied' ? 'Replied' : 'Approved'}</Tag> : <Tag kind="gray">Not contacted</Tag>}
        {latest && <Tag kind={latest.confirmation === 'dealerConfirmedInWriting' ? 'ok' : 'warn'}>{latest.confirmation === 'dealerConfirmedInWriting' ? 'Quote in writing' : 'Verbal quote, not confirmed'}</Tag>}
      </div>
      {o?.lastError && <div className={`${s.alert} ${s.alertBad}`}>{o.lastError}</div>}
      {latest && (
        <div className={s.tblWrap} style={{ marginTop: 10 }}>
          <table className={s.tbl}>
            <tbody>
              {latest.lines.map((l) => { const rl = req.lines.find((x) => x.lineId === l.lineId)!; return <tr key={l.lineId}><th scope="row">{rl.itemName}</th><td className={s.num}>{inr(l.unitPricePaise)} / {rl.unit} {latest.priceBasis === 'inclusiveOfGst' ? '(incl. GST)' : '+ GST'}</td></tr>; })}
              <tr><th scope="row">Freight</th><td className={s.num}>{latest.freight.kind === 'included' ? 'Included' : latest.freight.kind === 'charged' ? inr(latest.freight.amountPaise) : <Tag kind="warn">Not quoted</Tag>}</td></tr>
              <tr><th scope="row">Delivery / payment</th><td className={s.num}>{latest.deliveryDays} days · {latest.payment.advancePercent}% advance</td></tr>
            </tbody>
          </table>
          <div className={s.small} style={{ padding: 8 }}>Evidence: {latest.evidenceIds.map((id) => <EvidenceButton key={id} caseId={caseId} evidenceId={id} label={st.evidence[id]?.kind ?? 'source'} />)}</div>
        </div>
      )}
      {followup && (
        <div className={`${s.alert} ${s.alertWarn}`}>
          Still needed from this dealer: {followup.join('; ')}.
          {editable && dealer.phoneE164 && <> <button className={`${s.btn} ${s.sm}`} disabled={act.busy} onClick={() => void act.run(() => api.post(`/cases/${caseId}/dealers/${dealer.dealerId}/followup`))}>Ask on WhatsApp</button></>}
        </div>
      )}
      {latest?.confirmation === 'unconfirmed' && editable && (
        <div className={`${s.alert} ${s.alertInfo}`}>
          {pendingConf ? <>Waiting for the dealer to reply <strong>CONFIRM {pendingConf.code}</strong> on WhatsApp.</> : 'This quote was only said on a call. Send it to the dealer to confirm in writing before you can approve it.'}
          {' '}<button className={`${s.btn} ${s.sm}`} disabled={act.busy} onClick={() => void act.run(() => api.post(`/cases/${caseId}/dealers/${dealer.dealerId}/confirmation`))}>{pendingConf ? 'Send again' : 'Send for written confirmation'}</button>
        </div>
      )}
      {editable && st.mandate?.allowCalls && dealer.phoneE164 && (
        <div className={s.actions}>
          <span className={s.small}>AI phone call in</span>
          {(['hi', 'mr', 'en'] as const).map((lang) => (
            <button key={lang} className={`${s.btn} ${s.sec} ${s.sm}`} disabled={act.busy}
              onClick={() => { if (window.confirm(`Call ${dealer.name} now? The call starts by saying it is an AI assistant calling for you, and is recorded. It never agrees above your walk-away price.`)) void act.run(() => api.post(`/cases/${caseId}/dealers/${dealer.dealerId}/call`, { language: lang })); }}>
              {{ hi: 'Hindi', mr: 'Marathi', en: 'English' }[lang]}
            </button>
          ))}
          {o?.channel === 'call' && o.status === 'failed' && <span className={`${s.small} ${s.muted}`}>Use “Record what was said on a phone call” below after calling yourself.</span>}
        </div>
      )}
      {latest && editable && st.mandate && (
        <div className={s.actions}>
          <button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => void loadPlan.run()}>Check against my limits</button>
          {plan && plan.map((p) => { const rl = req.lines.find((x) => x.lineId === p.lineId)!; return <span key={p.lineId} className={s.small}>{rl.itemName}: {inr(p.dealerPricePaise)} → {p.action.kind === 'accept' ? <Tag kind="ok">within target</Tag> : p.action.kind === 'counter' ? <Tag kind="info">counter at {inr(p.action.pricePaise!)}</Tag> : <Tag kind="bad">above walk-away</Tag>}</span>; })}
          {plan?.some((p) => p.action.kind === 'counter') && <button className={`${s.btn} ${s.sm}`} disabled={act.busy} onClick={() => void act.run(async () => { await api.post(`/cases/${caseId}/dealers/${dealer.dealerId}/counter`); setPlan(null); })}>Send counter-offer</button>}
          <ErrorBox error={loadPlan.error} />
        </div>
      )}
      {editable && (
        <details style={{ marginTop: 12 }}>
          <summary>Add a reply from this dealer</summary>
          <label className={s.label} htmlFor={`m-${dealer.dealerId}`}>Paste the dealer's message</label>
          <textarea id={`m-${dealer.dealerId}`} className={s.input} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Hinge Rs 48 per piece, GST extra, transport 3400, delivery 5 days, 50% advance" />
          <div className={s.actions}>
            <label className={`${s.btn} ${s.sec} ${s.sm}`}>{file ? file.name : 'Attach quotation (photo/PDF)'}<input type="file" hidden accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
            <button className={s.btn} disabled={act.busy || (!text.trim() && !file)} onClick={ingest}>{act.busy ? 'Reading…' : 'Read quote'}</button>
          </div>
          <label className={s.label} htmlFor={`c-${dealer.dealerId}`}>Or record what was said on a phone call</label>
          <p className={`${s.small} ${s.muted}`}>The automatic calling agent is not connected yet. Note down a call you made: who said what.</p>
          <textarea id={`c-${dealer.dealerId}`} className={s.input} maxLength={20000} value={callText} onChange={(e) => setCallText(e.target.value)} placeholder="Me: rate for 300 hinges? Dealer: 48 rupees, delivery 3 days…" />
          <div className={s.actions}><button className={`${s.btn} ${s.sec}`} disabled={act.busy || callText.trim().length < 20} onClick={() => void act.run(async () => { await api.post(`/cases/${caseId}/dealers/${dealer.dealerId}/calls`, { transcript: callText }); setCallText(''); })}>Save call notes</button></div>
        </details>
      )}
      <ErrorBox error={act.error} />
      {!!messages.length && (
        <details style={{ marginTop: 8 }}>
          <summary>Conversation record ({messages.length})</summary>
          <ul className={s.list}>{messages.map((m) => <li key={m.evidenceId} className={s.small}>{new Date(m.at).toLocaleString('en-IN')} · <Tag kind="gray">{m.kind}</Tag> {m.title} <EvidenceButton caseId={caseId} evidenceId={m.evidenceId} label="Open" /></li>)}</ul>
        </details>
      )}
    </section>
  );
}
