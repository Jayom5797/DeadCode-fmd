import { useEffect, useState } from 'react';
import { api, toBase64 } from '../../api';
import { navigate } from '../../App';
import { ErrorBox, EvidenceButton, Tag, useAction } from '../../components';
import { days, inr } from '../../format';
import type { CaseDealer, Quote, QuoteCall } from '../../types';
import s from '../../ui.module.css';
import type { StepProps } from '../Workspace';

interface Preview { dealerId: string; text: string }

/** How often an open call is re-checked; results arrive by webhook when the call ends. */
const CALL_POLL_MS = 10_000;

const CHAT_END: Record<string, string> = {
  quoteComplete: 'the quote is complete and within your limits. Review and approve it.',
  roundsExhausted: 'the dealer did not come down enough after 2 counter-offers.',
  buyerStopped: 'you stopped it.',
  replyLimit: 'it reached its reply limit. Continue the conversation yourself.',
  failed: 'it stopped because of an error.',
};
const TERMINAL: readonly string[] = ['completed', 'failed', 'no_answer', 'voicemail'];

function CallBadge({ c }: { c: QuoteCall }) {
  if (c.status === 'completed' && c.reported?.unitPricePaise) return <Tag kind="ok">Quote received: {inr(c.reported.unitPricePaise)}/unit</Tag>;
  const map: Record<string, [string, 'ok' | 'warn' | 'bad' | 'info' | 'gray']> = {
    queued: ['Queued', 'gray'], ringing: ['Calling…', 'info'], in_progress: ['Calling…', 'info'], completed: ['Call completed', 'ok'],
    failed: ['Failed', 'bad'], no_answer: ['No answer', 'warn'], voicemail: ['Voicemail', 'warn'],
  };
  const [label, kind] = map[c.status] ?? [c.status, 'gray'];
  return <Tag kind={kind}>{label}</Tag>;
}
interface PlanItem { lineId: string; dealerPricePaise: number; action: { kind: 'accept' | 'counter' | 'walkAway'; pricePaise?: number; round?: number; reason?: string } }

export function QuotesStep({ view, caseId, reload, goTo }: StepProps) {
  const st = view.state;
  const editable = st.status === 'sourcing' || st.status === 'deciding';
  const [preview, setPreview] = useState<Preview[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const loadPreview = useAction(async () => setPreview(await api.get<Preview[]>(`/cases/${caseId}/outreach/preview`)));
  useEffect(() => { if (st.requirement) void loadPreview.run(); }, [caseId]);
  const approve = useAction(async () => { await api.post(`/cases/${caseId}/outreach/approve`, { dealerIds: [...chosen] }); setChosen(new Set()); await reload(); });
  const [callNote, setCallNote] = useState<string | null>(null);
  const callAll = useAction(async () => {
    const r = await api.post<{ initiated: number; failed: number; calls: { dealer_id: string; error?: string; reason?: string | null }[] }>('/quotes/call-bulk', { procurement_request_id: caseId, dealer_ids: [...chosen], language: 'hi' });
    setCallNote(`Calls started: ${r.initiated}. Failed: ${r.failed}.${r.calls.filter((x) => x.error ?? x.reason).map((x) => ` ${st.dealers[x.dealer_id]?.name ?? x.dealer_id}: ${x.error ?? x.reason}`).join('')}`);
    await reload();
  });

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
            <div className={s.actions}>
              <button className={s.btn} disabled={!chosen.size || approve.busy} onClick={() => void approve.run()}>{approve.busy ? 'Sending…' : `Send to ${chosen.size} dealer(s)`}</button>
              {st.mandate.allowCalls && <button className={`${s.btn} ${s.sec}`} disabled={!chosen.size || chosen.size > 5 || callAll.busy} onClick={() => { if (window.confirm(`Call ${chosen.size} dealer(s) now, one after another? Each call says it is an AI assistant calling for you and is recorded.`)) void callAll.run(); }}>{callAll.busy ? 'Calling…' : 'Call all selected (Hindi)'}</button>}
            </div>
            {callNote && <div className={`${s.alert} ${s.alertInfo}`}>{callNote}</div>}
            <ErrorBox error={approve.error} />
            <ErrorBox error={callAll.error} />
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
  const dealerCalls = Object.values(st.calls).filter((c) => c.dealerId === dealer.dealerId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const activeCall = dealerCalls.some((c) => !TERMINAL.includes(c.status));
  const chat = st.chats[dealer.dealerId];
  const chatting = chat?.status === 'active';
  // Call results and dealer WhatsApp replies (answered by the AI) arrive in the background.
  useEffect(() => {
    if (!activeCall && !chatting) return undefined;
    const t = setInterval(() => { void reload(); }, CALL_POLL_MS);
    return () => clearInterval(t);
  }, [activeCall, chatting]);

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
              <tr><th scope="row">Delivery / payment</th><td className={s.num}>{days(latest.deliveryDays)} · {latest.payment.advancePercent}% advance</td></tr>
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
      {editable && st.mandate && dealer.phoneE164 && (
        <div className={`${s.alert} ${chatting ? s.alertInfo : chat?.endedReason === 'failed' ? s.alertBad : ''}`}>
          {chatting ? (
            <>
              <strong>AI is chatting with {dealer.name} on WhatsApp</strong> ({chat.replies} {chat.replies === 1 ? 'reply' : 'replies'} sent).
              {' '}It asks for missing terms and their best price, and counters at your target. It never accepts an order; you approve the deal here.
              {' '}<button className={`${s.btn} ${s.sec} ${s.sm}`} disabled={act.busy} onClick={() => void act.run(() => api.post(`/cases/${caseId}/dealers/${dealer.dealerId}/chat/stop`))}>Stop AI chat</button>
            </>
          ) : (
            <>
              {chat && <div className={s.small} style={{ marginBottom: 6 }}>AI chat ended: {CHAT_END[chat.endedReason ?? 'failed']}{chat.endedDetail ? ` ${chat.endedDetail}` : ''}</div>}
              {dealer.onWhatsApp === false ? <span className={s.small}><Tag kind="gray">Not on WhatsApp</Tag> Use a call or add another number.</span> : (
                <button className={`${s.btn} ${s.sm}`} disabled={act.busy}
                  onClick={() => { if (window.confirm(`Let the AI chat with ${dealer.name} on your WhatsApp? It sends your quote request if not sent yet, asks for missing terms and their best price, and offers your target price. It never shares your walk-away price and never accepts an order.`)) void act.run(() => api.post(`/cases/${caseId}/dealers/${dealer.dealerId}/chat`)); }}>
                  {chat ? 'Restart AI chat on WhatsApp' : 'Let AI chat on WhatsApp'}
                </button>
              )}
              {dealer.onWhatsApp === null || dealer.onWhatsApp === undefined ? <span className={`${s.small} ${s.muted}`}> WhatsApp not checked yet (link WhatsApp, then use "Check WhatsApp" in Dealers).</span> : null}
            </>
          )}
        </div>
      )}
      {editable && st.mandate?.allowCalls && dealer.phoneE164 && (
        <div className={s.actions}>
          {dealer.preferredChannel === 'call' && <Tag kind="info">Prefers a call</Tag>}
          <span className={s.small}>Call for quote in</span>
          {(['hi', 'mr', 'en'] as const).map((lang) => (
            <button key={lang} className={`${s.btn} ${s.sec} ${s.sm}`} disabled={act.busy || activeCall}
              onClick={() => { if (window.confirm(`Call ${dealer.name} now? The AI agent says it is calling for you, that the call is recorded, and asks for availability, price, their best price, minimum order and delivery. It never offers a price itself and does not see your limits.`)) void act.run(() => api.post('/quotes/call', { procurement_request_id: caseId, dealer_id: dealer.dealerId, language: lang })); }}>
              {{ hi: 'Hindi', mr: 'Marathi', en: 'English' }[lang]}
            </button>
          ))}
        </div>
      )}
      {!!dealerCalls.length && (
        <div className={`${s.tblWrap} ${s.cardsWrap}`} style={{ marginTop: 8 }}>
          <table className={s.tbl}>
            <thead><tr><th>Call</th><th>Status</th><th>Reported by call agent</th><th>Record</th></tr></thead>
            <tbody>
              {dealerCalls.map((c) => (
                <tr key={c.quoteCallId}>
                  <td data-label="Call" className={s.small}>{new Date(c.createdAt).toLocaleString('en-IN')}<br />{c.provider}{c.account ? ` (${c.account})` : ''}</td>
                  <td data-label="Status"><CallBadge c={c} />{c.reason && <div className={s.small}>{c.reason}</div>}</td>
                  <td data-label="Reported by call agent" className={s.small}>{c.reported ? (
                    <>
                      {c.reported.isAvailable !== null && <div>Available: {c.reported.isAvailable ? 'yes' : 'no'}</div>}
                      {c.reported.raw.unit_price ? <div>Price: {c.reported.raw.unit_price}</div> : c.reported.unitPricePaise !== null && <div>Price: {inr(c.reported.unitPricePaise)}</div>}
                      {c.reported.raw.first_price && c.reported.raw.first_price !== c.reported.raw.unit_price && <div>First price: {c.reported.raw.first_price}</div>}
                      {c.reported.moq !== null && <div>Min. order: {c.reported.moq}</div>}
                      {c.reported.deliveryDays !== null && <div>Delivery: {days(c.reported.deliveryDays)}</div>}
                      {c.reported.raw.transport && <div>Transport: {c.reported.raw.transport}</div>}
                      {c.reported.raw.dispatch_from && <div>Dispatch from: {c.reported.raw.dispatch_from}</div>}
                      <div className={s.muted}>Unverified until the dealer confirms in writing.</div>
                    </>
                  ) : '—'}</td>
                  <td>
                    {c.transcriptEvidenceId && <EvidenceButton caseId={caseId} evidenceId={c.transcriptEvidenceId} label="Transcript" />}
                    {c.recordingUrl && <a className={s.evBtn} href={c.recordingUrl} target="_blank" rel="noreferrer noopener">Recording</a>}
                    {c.payloadEvidenceIds.map((id) => <EvidenceButton key={id} caseId={caseId} evidenceId={id} label="Raw" />)}
                    {editable && c.transcriptEvidenceId && TERMINAL.includes(c.status) && (
                      <div><button className={`${s.btn} ${s.sec} ${s.sm}`} style={{ marginTop: 4 }} disabled={act.busy} title="Read the saved transcript again to build the quote; the dealer is not called again"
                        onClick={() => void act.run(() => api.post(`/cases/${caseId}/calls/${c.quoteCallId}/reread`))}>{act.busy ? 'Reading…' : 'Re-read call'}</button></div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {activeCall && <div className={`${s.small} ${s.muted}`} style={{ padding: 6 }}>Call in progress. Results appear here when the call ends (refreshing every 10 seconds).</div>}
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
