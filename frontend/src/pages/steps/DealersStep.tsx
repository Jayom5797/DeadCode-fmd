import { FormEvent, useState } from 'react';
import { api } from '../../api';
import { ErrorBox, Tag, useAction } from '../../components';
import { GST_STATES, inr } from '../../format';
import type { PlaceCandidate } from '../../types';
import s from '../../ui.module.css';
import type { StepProps } from '../Workspace';

export function DealersStep({ view, caseId, reload, goTo }: StepProps) {
  const st = view.state;
  const req = st.requirement;
  const editable = st.status === 'sourcing' || st.status === 'deciding';
  const [radius, setRadius] = useState(25);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<PlaceCandidate[] | null>(null);
  const search = useAction(async () => setFound(await api.post<PlaceCandidate[]>(`/cases/${caseId}/dealers/search`, { radiusKm: radius, query: query || undefined })));
  const add = useAction(async (body: object) => { await api.post(`/cases/${caseId}/dealers`, body); await reload(); });
  const remove = useAction(async (dealerId: string) => { await api.del(`/cases/${caseId}/dealers/${dealerId}`); await reload(); });

  if (!req) return <section className={s.panel}><div className={s.empty}>Confirm the specification first. <button className={`${s.btn} ${s.sm}`} onClick={() => goTo(1)}>Go to specifications</button></div></section>;
  const dealers = Object.values(st.dealers);

  return (
    <>
      <section className={s.panel}>
        <div className={s.eyebrow}>Step 3 · Dealers</div>
        <h1>Who should quote?</h1>
        <p className={s.muted}>Search nearby shops on the map or add dealers you already know. Nobody is contacted until you approve it.</p>
        {editable && (
          <form className={s.actions} onSubmit={(e) => { e.preventDefault(); void search.run(); }}>
            <input className={s.input} style={{ maxWidth: 360 }} placeholder={`${req.lines.map((l) => l.itemName).join(' ')} dealer near ${st.buyer.city}`} value={query} onChange={(e) => setQuery(e.target.value)} />
            <label className={s.small} htmlFor="rad">Within</label>
            <select id="rad" className={s.input} style={{ maxWidth: 110 }} value={radius} onChange={(e) => setRadius(Number(e.target.value))}>{[5, 10, 25, 50].map((r) => <option key={r} value={r}>{r} km</option>)}</select>
            <button className={s.btn} disabled={search.busy || !st.buyer.location}>{search.busy ? 'Searching…' : 'Search nearby'}</button>
            {!st.buyer.location && <span className={`${s.small} ${s.muted}`}>Shop location was not shared, so map search is off. Add dealers below.</span>}
          </form>
        )}
        <ErrorBox error={search.error} />
        {found && (
          found.length === 0 ? <div className={s.empty}>No new dealers found. Try a wider radius or different words.</div> : (
            <div className={s.tblWrap}>
              <table className={s.tbl}>
                <thead><tr><th>Shop (Google Maps)</th><th>Phone</th><th>City / state</th><th /></tr></thead>
                <tbody>
                  {found.map((p) => (
                    <tr key={p.placeId}>
                      <td><strong>{p.name}</strong><div className={`${s.small} ${s.muted}`}>{p.address}</div>{p.mapsUri && <a className={s.small} href={p.mapsUri} target="_blank" rel="noreferrer noopener">Map</a>}</td>
                      <td>{p.phoneE164 ?? <span className={s.muted}>none listed</span>}</td>
                      <td>{p.city ?? '?'} / {p.stateName ?? '?'}</td>
                      <td><button className={`${s.btn} ${s.sm}`} disabled={add.busy} onClick={() => void add.run({ name: p.name, city: p.city ?? st.buyer.city, stateCode: null, stateName: p.stateName, phoneE164: p.phoneE164, address: p.address, source: 'googlePlaces', sourceRef: p.placeId, location: p.location })}>Add</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
        <ErrorBox error={add.error} />
        {editable && <ManualDealer onAdd={(b) => add.run(b)} busy={add.busy} defaultCity={st.buyer.city} defaultState={st.buyer.stateCode} />}
      </section>

      <section className={s.panel}>
        <h2>Selected dealers ({dealers.length})</h2>
        {!dealers.length && <div className={s.empty}>No dealers yet.</div>}
        {!!dealers.length && <p className={`${s.small} ${s.muted}`}>Add only businesses you may contact for this purchase. Their name and number are stored with this purchase and deleted with it.</p>}
        <ul className={s.list}>
          {dealers.map((d) => (
            <li key={d.dealerId}>
              <strong>{d.name}</strong> · {d.city} (GST state {d.stateCode}) · {d.phoneE164 ?? <Tag kind="warn">no phone</Tag>} · <Tag kind="gray">{d.source === 'googlePlaces' ? 'Google Maps' : 'Added by you'}</Tag>
              {editable && !st.quotes.some((q) => q.dealer.dealerId === d.dealerId) && <> <button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => void remove.run(d.dealerId)}>Remove</button></>}
            </li>
          ))}
        </ul>
        <ErrorBox error={remove.error} />
      </section>

      <MandateForm view={view} caseId={caseId} reload={reload} goTo={goTo} />
    </>
  );
}

function ManualDealer({ onAdd, busy, defaultCity, defaultState }: { onAdd: (b: object) => Promise<unknown>; busy: boolean; defaultCity: string; defaultState: string }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState(defaultCity);
  const [stateCode, setStateCode] = useState(defaultState);
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const digits = phone.replace(/[^\d+]/g, '');
    const e164 = /^\+/.test(digits) ? digits : `+91${digits.slice(-10)}`;
    await onAdd({ name: name.trim(), city: city.trim(), stateCode, phoneE164: e164, address: null, source: 'buyer', sourceRef: null, location: null });
    setName(''); setPhone('');
  };
  return (
    <form onSubmit={(e) => void submit(e)}>
      <h3 style={{ marginTop: 16 }}>Add a dealer you know</h3>
      <div className={s.grid2}>
        <div><label className={s.label} htmlFor="dn">Shop name</label><input id="dn" className={s.input} required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div><label className={s.label} htmlFor="dp">WhatsApp number</label><input id="dp" className={s.input} required inputMode="tel" pattern="[+\d\s-]{10,16}" placeholder="98220 12345" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        <div><label className={s.label} htmlFor="dc">City</label><input id="dc" className={s.input} required maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} /></div>
        <div><label className={s.label} htmlFor="ds">State</label><select id="ds" className={s.input} value={stateCode} onChange={(e) => setStateCode(e.target.value)}>{GST_STATES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></div>
      </div>
      <div className={s.actions}><button className={`${s.btn} ${s.sec}`} disabled={busy}>Add dealer</button></div>
    </form>
  );
}

function MandateForm({ view, caseId, reload, goTo }: StepProps) {
  const st = view.state;
  const req = st.requirement!;
  const m = st.mandate;
  const toR = (p: number | undefined): string => (p === undefined ? '' : String(p / 100));
  const [lines, setLines] = useState<Record<string, { target: string; walk: string }>>(
    Object.fromEntries(req.lines.map((l) => [l.lineId, { target: toR(m?.lines[l.lineId]?.targetPaise), walk: toR(m?.lines[l.lineId]?.walkAwayPaise) }])));
  const [maxDays, setMaxDays] = useState(m?.maxDeliveryDays ? String(m.maxDeliveryDays) : '');
  const [allowCalls, setAllowCalls] = useState(m?.allowCalls ?? false);
  const [rate, setRate] = useState(m?.freightRatePaisePerKm ? String(m.freightRatePaisePerKm / 100) : '');
  const save = useAction(async () => {
    const paise = (r: string): number => Math.round(Number(r) * 100);
    await api.put(`/cases/${caseId}/mandate`, {
      lines: Object.fromEntries(req.lines.map((l) => [l.lineId, { targetPaise: paise(lines[l.lineId].target), walkAwayPaise: paise(lines[l.lineId].walk) }])),
      maxDeliveryDays: maxDays ? Number(maxDays) : null, allowCalls, freightRatePaisePerKm: rate ? paise(rate) : null,
    });
    await reload();
  });
  const editable = st.status === 'sourcing' || st.status === 'deciding';
  return (
    <section className={s.panel}>
      <h2>Your negotiation limits</h2>
      <p className={s.muted}>FindMyDeal counters at your target price and never agrees above your walk-away price. These are never shown to dealers.</p>
      <form onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
        <div className={s.tblWrap}>
          <table className={s.tbl}>
            <thead><tr><th>Item</th><th className={s.num}>Quantity</th><th>Target price per unit (₹)</th><th>Walk-away price per unit (₹)</th></tr></thead>
            <tbody>
              {req.lines.map((l) => (
                <tr key={l.lineId}>
                  <th scope="row">{l.itemName}</th><td className={s.num}>{l.quantity} {l.unit}</td>
                  <td><input className={s.input} type="number" min={0} step={0.01} required disabled={!editable} value={lines[l.lineId].target} onChange={(e) => setLines({ ...lines, [l.lineId]: { ...lines[l.lineId], target: e.target.value } })} /></td>
                  <td><input className={s.input} type="number" min={0} step={0.01} required disabled={!editable} value={lines[l.lineId].walk} onChange={(e) => setLines({ ...lines, [l.lineId]: { ...lines[l.lineId], walk: e.target.value } })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={s.grid3}>
          <div><label className={s.label} htmlFor="md">Latest acceptable delivery (days, optional)</label><input id="md" className={s.input} type="number" min={1} disabled={!editable} value={maxDays} onChange={(e) => setMaxDays(e.target.value)} /></div>
          <div><label className={s.label} htmlFor="fr">Your transporter rate (₹/km, optional)</label><input id="fr" className={s.input} type="number" min={0} step={0.01} disabled={!editable} value={rate} onChange={(e) => setRate(e.target.value)} /><span className={`${s.small} ${s.muted}`}>Used only to estimate freight when a dealer does not quote it; always labelled as an estimate.</span></div>
          <div><label className={s.label}><input type="checkbox" checked={allowCalls} disabled={!editable} onChange={(e) => setAllowCalls(e.target.checked)} /> Allow AI phone calls to dealers</label><span className={`${s.small} ${s.muted}`}>Calls always start by saying they are from an AI assistant on your behalf.</span></div>
        </div>
        {m && <p className={s.small}>Saved: {req.lines.map((l) => `${l.itemName} target ${inr(m.lines[l.lineId].targetPaise)}, walk-away ${inr(m.lines[l.lineId].walkAwayPaise)}`).join(' · ')}</p>}
        <ErrorBox error={save.error} />
        <div className={s.actions}>
          {editable && <button className={s.btn} disabled={save.busy}>Save limits</button>}
          <span className={s.spacer} />
          <button type="button" className={`${s.btn} ${s.sec}`} disabled={!m || !Object.keys(st.dealers).length} onClick={() => goTo(3)}>Continue to quotes</button>
        </div>
      </form>
    </section>
  );
}
