import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { api, toBase64 } from '../../api';
import { ErrorBox, EvidenceButton, StatusTag, useAction } from '../../components';
import type { NextStep } from '../../types';
import { speak } from '../../voice';
import s from '../../ui.module.css';
import type { StepProps } from '../Workspace';

const UNITS = ['pcs', 'set', 'kg', 'm', 'box'] as const;

export function SpecsStep({ view, caseId, reload, goTo }: StepProps) {
  const st = view.state;
  const editable = st.status === 'clarifying';
  const [researchNote, setResearchNote] = useState<string | null>(null);
  const research = useAction(async (lineId: string) => {
    const r = await api.post<{ dropped: number }>(`/cases/${caseId}/lines/${lineId}/research`);
    setResearchNote(r.dropped ? `${r.dropped} suggested specification(s) were discarded because the web sources did not support them.` : null);
    await reload();
  });
  const autoRan = useRef(new Set<string>());
  useEffect(() => {
    const n = view.next;
    if (n.kind === 'research' && !autoRan.current.has(n.lineId) && !research.busy && !research.error) {
      autoRan.current.add(n.lineId);
      void research.run(n.lineId);
    }
  }, [view.next]);

  if (!st.lineOrder.length) return <section className={s.panel}><div className={s.empty}>No items yet. <button className={`${s.btn} ${s.sm}`} onClick={() => goTo(0)}>Go to request</button></div></section>;

  return (
    <>
      <section className={s.panel}>
        <div className={s.eyebrow}>Step 2 · Specifications</div>
        <h1>Confirm exactly what to buy</h1>
        <p className={s.muted}>I researched which details define each item. Nothing is filled in unless it came from you, your bill or photo, and every value shows where it came from.</p>
        {research.busy && <div className={`${s.alert} ${s.alertInfo}`} role="status">Researching specifications on the web…</div>}
        {researchNote && <div className={`${s.alert} ${s.alertWarn}`}>{researchNote}</div>}
        <ErrorBox error={research.error} />
        {!!research.error && view.next.kind === 'research' && (
          <div className={s.actions}>
            <button className={s.btn} onClick={() => void research.run(view.next.kind === 'research' ? view.next.lineId : '')}>Retry research</button>
            <span className={s.small}>Or add the specifications yourself below.</span>
          </div>
        )}
        {editable && <NextCard next={view.next} caseId={caseId} reload={reload} view={view} />}
        {editable && <Uploads caseId={caseId} reload={reload} canUpload={st.lineOrder.some((id) => view.specs[id].length > 0)} />}
      </section>

      {st.lineOrder.map((lineId) => {
        const line = st.lines[lineId];
        const specs = view.specs[lineId];
        return (
          <section key={lineId} className={s.panel}>
            <h2>{line.item.itemName}</h2>
            <p className={s.small}>
              From your words: “{line.item.quote}”{line.item.usage && <> · for {line.item.usage.text}</>} · <EvidenceButton caseId={caseId} evidenceId={st.request!.evidenceId} label="Transcript" />
            </p>
            <p className={s.small}>Quantity: <strong>{line.quantity ?? 'not set'} {line.unit ?? ''}</strong> · HSN: <strong>{line.hsnCode ?? 'not set'}</strong> {line.hsnSourceIds.map((id) => <EvidenceButton key={id} caseId={caseId} evidenceId={id} />)}</p>
            {specs.length ? (
              <div className={s.tblWrap}>
                <table className={s.tbl}>
                  <thead><tr><th>Specification</th><th>Value</th><th>Status</th><th>Sources</th></tr></thead>
                  <tbody>
                    {specs.map((a) => {
                      const c = line.checklist.find((x) => x.key === a.key);
                      return (
                        <tr key={a.key} className={a.status === 'missing' ? s.rowBad : a.status === 'needsConfirmation' ? s.rowWarn : ''}>
                          <th scope="row">{a.label}{c && <div className={`${s.small} ${s.muted}`}>{c.whyItMatters} {c.sourceIds.map((id) => <EvidenceButton key={id} caseId={caseId} evidenceId={id} label="Why" />)}</div>}</th>
                          <td>{a.value ?? <span className={s.muted}>Not provided</span>}</td>
                          <td><StatusTag status={a.status} /></td>
                          <td>{a.sourceIds.map((id) => <EvidenceButton key={id} caseId={caseId} evidenceId={id} label={st.evidence[id]?.kind === 'buyerAnswer' ? 'Your answer' : st.evidence[id]?.kind === 'upload' ? 'Upload' : 'Source'} />)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : <div className={s.empty}>No specifications yet.</div>}
            {editable && <CustomSpec caseId={caseId} lineId={lineId} reload={reload} />}
          </section>
        );
      })}
    </>
  );
}

function NextCard({ next, caseId, reload, view }: { next: NextStep; caseId: string; reload: () => Promise<void>; view: StepProps['view'] }) {
  const [value, setValue] = useState('');
  const [perUnit, setPerUnit] = useState(true);
  const [unit, setUnit] = useState<(typeof UNITS)[number]>('pcs');
  const [days, setDays] = useState('');
  useEffect(() => { setValue(''); }, [JSON.stringify(next)]);
  const act = useAction(async (fn: () => Promise<unknown>) => { await fn(); await reload(); });
  const answer = (lineId: string, key: string, v: string): void => void act.run(() => api.post(`/cases/${caseId}/lines/${lineId}/answers`, { key, value: v }));
  const spoken = {
    discrepancy: next.kind === 'discrepancy' ? `Your sources disagree on ${next.label}. Which one is right?` : '',
    confirm: next.kind === 'confirm' ? `Is ${next.label} ${next.value}?` : '',
    ask: next.kind === 'ask' ? `What ${next.label} do you need?` : '',
    quantity: next.kind === 'quantity' ? `How many ${next.itemName} do you need?` : '',
    hsn: next.kind === 'hsn' ? `What is the HSN code for ${next.itemName}?` : '',
    ready: next.kind === 'ready' ? 'Everything is confirmed. Please confirm the requirement.' : '',
  }[next.kind as 'ask'] ?? '';
  useEffect(() => { speak(spoken); }, [spoken]);
  const submit = (e: FormEvent, f: () => void): void => { e.preventDefault(); f(); };

  let body: ReactNode = null;
  switch (next.kind) {
    case 'research': body = <p>Researching {next.itemName}…</p>; break;
    case 'discrepancy':
      body = (
        <>
          <h3>Your sources disagree on {next.label}</h3>
          <p className={s.muted}>Which one is right? I will not choose for you.</p>
          <div className={s.chips}>
            {next.candidates.map((c) => (
              <span key={c.sourceId + c.value}>
                <button className={s.chip} onClick={() => answer(next.lineId, next.key, c.value)}>{c.value}</button>
                <EvidenceButton caseId={caseId} evidenceId={c.sourceId} label={view.state.evidence[c.sourceId]?.title ?? 'Source'} />
              </span>
            ))}
          </div>
          <form onSubmit={(e) => submit(e, () => answer(next.lineId, next.key, value))} className={s.actions}>
            <input className={s.input} style={{ maxWidth: 320 }} placeholder="Or type the correct value" value={value} onChange={(e) => setValue(e.target.value)} />
            <button className={s.btn} disabled={!value.trim()}>Save</button>
          </form>
        </>
      );
      break;
    case 'confirm':
      body = (
        <>
          <h3>Is {next.label} “{next.value}”?</h3>
          <p className={s.muted}>Found in {next.sourceIds.map((id) => <EvidenceButton key={id} caseId={caseId} evidenceId={id} label={view.state.evidence[id]?.title ?? 'source'} />)}</p>
          <div className={s.actions}>
            <button className={s.btn} onClick={() => void act.run(() => api.post(`/cases/${caseId}/lines/${next.lineId}/confirm`, { key: next.key, value: next.value, sourceId: next.sourceIds[next.sourceIds.length - 1] }))}>Yes, confirm</button>
            <form onSubmit={(e) => submit(e, () => answer(next.lineId, next.key, value))} className={s.actions} style={{ marginTop: 0 }}>
              <input className={s.input} style={{ maxWidth: 260 }} placeholder="No, it is…" value={value} onChange={(e) => setValue(e.target.value)} />
              <button className={`${s.btn} ${s.sec}`} disabled={!value.trim()}>Correct it</button>
            </form>
          </div>
        </>
      );
      break;
    case 'ask':
      body = (
        <>
          <h3>What {next.label.toLowerCase()} do you need?</h3>
          {next.whyItMatters && <p className={s.muted}>{next.whyItMatters}</p>}
          {!!next.options.length && <div className={s.chips}>{next.options.map((o) => <button key={o} className={s.chip} onClick={() => answer(next.lineId, next.key, o)}>{o}</button>)}</div>}
          <form onSubmit={(e) => submit(e, () => answer(next.lineId, next.key, value))} className={s.actions}>
            <input className={s.input} style={{ maxWidth: 320 }} placeholder="Type your answer" value={value} onChange={(e) => setValue(e.target.value)} />
            <button className={s.btn} disabled={!value.trim()}>Save answer</button>
          </form>
          <p className={`${s.small} ${s.muted}`}>Not sure? Upload an old bill or a photo of where it is used.</p>
        </>
      );
      break;
    case 'quantity':
      body = (
        <form onSubmit={(e) => submit(e, () => void act.run(() => api.post(`/cases/${caseId}/lines/${next.lineId}/quantity`, { ...(perUnit && next.usageUnits ? { perUsageUnit: Number(value) } : { total: Number(value) }), unit })))}>
          <h3>How many {next.itemName} do you need?</h3>
          {next.usageUnits && (
            <div className={s.chips}>
              <button type="button" className={`${s.chip} ${perUnit ? s.chipOn : ''}`} onClick={() => setPerUnit(true)}>Per unit of “{next.usageText}”</button>
              <button type="button" className={`${s.chip} ${!perUnit ? s.chipOn : ''}`} onClick={() => setPerUnit(false)}>Total</button>
            </div>
          )}
          <div className={s.actions}>
            <input className={s.input} style={{ maxWidth: 140 }} type="number" min={1} step={1} required value={value} onChange={(e) => setValue(e.target.value)} />
            <select className={s.input} style={{ maxWidth: 110 }} value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
            <button className={s.btn}>Save</button>
            {perUnit && next.usageUnits && Number(value) > 0 && <span className={s.small}>I will calculate the total from {next.usageUnits} units.</span>}
          </div>
        </form>
      );
      break;
    case 'unit':
      body = <><h3>In what unit do you buy {next.itemName}?</h3><div className={s.chips}>{UNITS.map((u) => <button key={u} className={s.chip} onClick={() => void act.run(() => api.post(`/cases/${caseId}/lines/${next.lineId}/quantity`, { total: view.state.lines[next.lineId].quantity, unit: u }))}>{u}</button>)}</div></>;
      break;
    case 'hsn':
      body = (
        <form onSubmit={(e) => submit(e, () => void act.run(() => api.post(`/cases/${caseId}/lines/${next.lineId}/hsn`, { hsnCode: value.trim() })))}>
          <h3>HSN code for {next.itemName}</h3>
          <p className={s.muted}>GST depends on it. It is printed on any old bill for this item. Dealers can also tell you.</p>
          <div className={s.actions}><input className={s.input} style={{ maxWidth: 160 }} pattern="\d{4,8}" required value={value} onChange={(e) => setValue(e.target.value)} /><button className={s.btn}>Save</button></div>
        </form>
      );
      break;
    case 'ready':
      body = (
        <form onSubmit={(e) => submit(e, () => void act.run(() => api.post(`/cases/${caseId}/requirement/confirm`, { requiredWithinDays: days ? Number(days) : null })))}>
          <h3>Everything is confirmed</h3>
          <p className={s.muted}>Confirming locks the specification. Dealers will be asked to quote exactly this.</p>
          <div className={s.actions}>
            <label className={s.small} htmlFor="days">Needed within (days, optional)</label>
            <input id="days" className={s.input} style={{ maxWidth: 100 }} type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />
            <button className={s.btn}>Confirm requirement</button>
          </div>
        </form>
      );
      break;
    default: body = null;
  }
  if (!body) return null;
  return <div className={s.ask} aria-live="polite"><div className={s.eyebrow}>Next question</div>{body}<ErrorBox error={act.error} /></div>;
}

function Uploads({ caseId, reload, canUpload }: { caseId: string; reload: () => Promise<void>; canUpload: boolean }) {
  const [kind, setKind] = useState<'bill' | 'photo'>('photo');
  const up = useAction(async (f: File) => {
    await api.post(`/cases/${caseId}/uploads`, { fileBase64: toBase64(await f.arrayBuffer()), mimeType: f.type, kind, filename: f.name });
    await reload();
  });
  return (
    <div className={s.actions}>
      <div className={s.chips} role="group" aria-label="Upload type">
        <button className={`${s.chip} ${kind === 'photo' ? s.chipOn : ''}`} onClick={() => setKind('photo')}>Photo of where it is used</button>
        <button className={`${s.chip} ${kind === 'bill' ? s.chipOn : ''}`} onClick={() => setKind('bill')}>Old bill / invoice</button>
      </div>
      <label className={`${s.btn} ${s.sec}`} aria-disabled={!canUpload || up.busy}>
        {up.busy ? 'Reading…' : 'Choose file'}
        <input type="file" hidden accept="image/jpeg,image/png,image/webp,application/pdf" disabled={!canUpload || up.busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void up.run(f); }} />
      </label>
      <span className={`${s.small} ${s.muted}`}>JPEG, PNG, WebP or PDF up to 4 MB. Values read from it still need your confirmation.</span>
      <ErrorBox error={up.error} />
    </div>
  );
}

function CustomSpec({ caseId, lineId, reload }: { caseId: string; lineId: string; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [value, setValue] = useState('');
  const act = useAction(async () => {
    const key = label.trim().toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : '')).replace(/^[^a-z]+/, '') || 'custom';
    await api.post(`/cases/${caseId}/lines/${lineId}/answers`, { key, label: label.trim(), value: value.trim() });
    setOpen(false); setLabel(''); setValue('');
    await reload();
  });
  if (!open) return <div className={s.actions}><button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => setOpen(true)}>Add a specification</button></div>;
  return (
    <form className={s.actions} onSubmit={(e) => { e.preventDefault(); void act.run(); }}>
      <input className={s.input} style={{ maxWidth: 220 }} placeholder="e.g. Thickness" required maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
      <input className={s.input} style={{ maxWidth: 220 }} placeholder="e.g. 3 mm" required maxLength={200} value={value} onChange={(e) => setValue(e.target.value)} />
      <button className={s.btn}>Add</button>
      <button type="button" className={`${s.btn} ${s.sec}`} onClick={() => setOpen(false)}>Cancel</button>
      <ErrorBox error={act.error} />
    </form>
  );
}
