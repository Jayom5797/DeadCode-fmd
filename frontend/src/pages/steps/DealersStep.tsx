import { FormEvent, useState } from 'react';
import { api } from '../../api';
import { ErrorBox, Tag, useAction } from '../../components';
import { GST_STATES, inr } from '../../format';
import { IconPlus } from '../../icons';
import type { PlaceCandidate } from '../../types';
import s from '../../ui.module.css';
import type { StepProps } from '../Workspace';

/** Search results shown per page on phones. */
const PAGE = 5;

interface DealerSearchResult {
  readonly center: { readonly lat: number; readonly lng: number; readonly label: string };
  readonly places: PlaceCandidate[];
  readonly directoryConfigured: boolean;
}

const SOURCE_LABEL: Record<string, string> = { openStreetMap: 'OpenStreetMap', googlePlaces: 'Google Maps', buyer: 'Added by you', directory: 'Merchant directory', webSearch: 'Found on the web' };

/** Normalises an Indian or international phone number to E.164; null when it is not a plausible number. */
function toE164(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return /^\+[1-9]\d{7,14}$/.test(digits) ? digits : null;
  const local = digits.replace(/^0+/, '').replace(/^91(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
}

export function DealersStep({ view, caseId, reload, goTo }: StepProps) {
  const st = view.state;
  const req = st.requirement;
  const editable = st.status === 'sourcing' || st.status === 'deciding';
  const [radius, setRadius] = useState(25);
  const [found, setFound] = useState<DealerSearchResult | null>(null);
  const [phones, setPhones] = useState<Record<string, string>>({});
  // Phones show PAGE results at a time ("Show more"); desktop always shows the full list (CSS-only hiding).
  const [shown, setShown] = useState(PAGE);
  const search = useAction(async () => { setFound(await api.post<DealerSearchResult>(`/cases/${caseId}/dealers/search`, { radiusKm: radius })); setPhones({}); setShown(PAGE); });
  const [web, setWeb] = useState<PlaceCandidate[] | null>(null);
  const searchWeb = useAction(async () => { const r = await api.post<{ places: PlaceCandidate[] }>(`/cases/${caseId}/dealers/search-web`, {}); setWeb(r.places); setShown(PAGE); });
  const checkWa = useAction(async () => { await api.post(`/cases/${caseId}/dealers/whatsapp-check`, {}); await reload(); });
  const add = useAction(async (body: object) => { await api.post(`/cases/${caseId}/dealers`, body); await reload(); });
  const remove = useAction(async (dealerId: string) => { await api.del(`/cases/${caseId}/dealers/${dealerId}`); await reload(); });

  if (!req) return <section className={s.panel}><div className={s.empty}>Confirm the specification first. <button className={`${s.btn} ${s.sm}`} onClick={() => goTo(1)}>Go to specifications</button></div></section>;
  const dealers = Object.values(st.dealers);
  const results = [...(found?.places ?? []), ...(web ?? [])];

  return (
    <>
      <section className={s.panel}>
        <div className={s.eyebrow}>Step 3 · Dealers</div>
        <h1>Who should quote?</h1>
        <p className={s.muted}>Search nearby shops on the map or add dealers you already know. Nobody is contacted until you approve it.</p>
        {editable && (
          <form className={s.actions} onSubmit={(e) => { e.preventDefault(); void search.run(); }}>
            <label className={s.small} htmlFor="rad">Hardware and building-supply shops within</label>
            <select id="rad" className={s.input} style={{ maxWidth: 110 }} value={radius} onChange={(e) => setRadius(Number(e.target.value))}>{[5, 10, 25, 50].map((r) => <option key={r} value={r}>{r} km</option>)}</select>
            <button className={s.btn} disabled={search.busy}>{search.busy ? 'Searching…' : 'Search nearby'}</button>
            <button type="button" className={`${s.btn} ${s.sec}`} disabled={searchWeb.busy} onClick={() => void searchWeb.run()}>{searchWeb.busy ? 'Searching the web…' : 'Search the web for dealers'}</button>
            {!st.buyer.location && <span className={`${s.small} ${s.muted}`}>Shop location was not shared, so the search centres on {st.buyer.city}.</span>}
          </form>
        )}
        <ErrorBox error={search.error} />
        <ErrorBox error={searchWeb.error} />
        {(found || web) && (
          results.length === 0 ? <div className={s.empty}>No new dealers found{found ? ` near ${found.center.label}` : ' on the web'}. Try a wider radius, search the web, or add dealers you know below.</div> : (
            <>
              <p className={`${s.small} ${s.muted}`}>
                {results.length} dealers{found ? ` near ${found.center.label}` : ''}.{found && !found.directoryConfigured ? ' Merchant directory is not set up.' : ''} Web results link to the page each number came from. Most map entries have no phone number; type the WhatsApp number if you know it, or add the shop without one.
              </p>
              <div className={`${s.tblWrap} ${s.cardsWrap} ${s.dealerCards}`}>
                <table className={s.tbl}>
                  <thead><tr><th>Shop</th><th>Type</th><th className={s.num}>Distance</th><th>Phone</th><th>City / state</th><th /></tr></thead>
                  <tbody>
                    {results.map((p, i) => {
                      const typed = phones[p.placeId] ?? '';
                      const phone = p.phoneE164 ?? (typed.trim() ? toE164(typed) : null);
                      const badPhone = !p.phoneE164 && typed.trim() !== '' && phone === null;
                      return (
                        <tr key={p.placeId} className={i >= shown ? s.phoneHidden : undefined}>
                          <td className={s.dShop}>
                            <span className={s.dAvatar} aria-hidden="true">{p.name.trim().charAt(0).toUpperCase() || '?'}</span>
                            <strong className={s.dName}>{p.name}</strong>
                            {p.address && <div className={`${s.small} ${s.muted} ${s.dAddr}`}>{p.address}</div>}
                            {p.mapsUri && <a className={`${s.small} ${s.dMap}`} href={p.mapsUri} target="_blank" rel="noreferrer noopener">{p.source === 'webSearch' ? 'Source page' : 'View on map'}</a>}
                          </td>
                          <td className={s.dType}><span className={s.dChip}>{p.source === 'directory' ? `Directory · prefers ${p.channel === 'call' ? 'call' : 'WhatsApp'}` : p.kind}</span></td>
                          <td className={`${s.num} ${s.dDist}`}><span className={s.dDistPill}>{p.distanceKm === null ? '?' : `${p.distanceKm.toFixed(1)} km`}</span></td>
                          <td className={s.dPhone}>
                            {p.phoneE164 ? <span className={s.dPhoneNum}>{p.phoneE164}</span> : (
                              <input className={`${s.input} ${s.cellInput}`} inputMode="tel" aria-label={`WhatsApp number for ${p.name}`} placeholder="WhatsApp number" value={typed} onChange={(e) => setPhones({ ...phones, [p.placeId]: e.target.value })} />
                            )}
                            {badPhone && <div className={`${s.small}`}><Tag kind="warn">not a valid number</Tag></div>}
                          </td>
                          <td className={`${s.dCity} ${s.small}`}>{[p.city, p.stateName].filter(Boolean).join(', ') || 'Location not listed'}</td>
                          <td className={s.dAdd}><button className={`${s.btn} ${s.sm}`} disabled={add.busy || badPhone} onClick={() => void add.run({ name: p.name, city: p.city ?? st.buyer.city, stateCode: null, stateName: p.stateName, phoneE164: phone, address: p.address || null, source: p.source ?? 'openStreetMap', sourceRef: p.source === 'webSearch' ? p.mapsUri : p.placeId, location: p.location, preferredChannel: p.channel ?? null })}><IconPlus />Add</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {results.length > shown && (
                <div className={`${s.loadMore} ${s.phoneOnly}`}>
                  <span className={`${s.small} ${s.muted}`}>Showing {shown} of {results.length}</span>
                  <button className={`${s.btn} ${s.sec}`} onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, results.length - shown)} more</button>
                </div>
              )}
              <p className={`${s.small} ${s.muted}`}>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer noopener">OpenStreetMap contributors</a>.</p>
            </>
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
              <strong>{d.name}</strong> · {d.city} (GST state {d.stateCode}) · {d.phoneE164 ?? <Tag kind="warn">no phone</Tag>} · <Tag kind="gray">{SOURCE_LABEL[d.source] ?? d.source}</Tag>
              {d.phoneE164 && <> <Tag kind={d.onWhatsApp ? 'ok' : d.onWhatsApp === false ? 'gray' : 'warn'}>{d.onWhatsApp ? 'On WhatsApp' : d.onWhatsApp === false ? 'Not on WhatsApp' : 'WhatsApp not checked'}</Tag></>}
              {d.preferredChannel && <> <Tag kind="info">Prefers {d.preferredChannel === 'call' ? 'a call' : 'WhatsApp chat'}</Tag></>}
              <div className={`${s.small} ${s.muted}`}>{d.location ? `Location for transport: ${d.locationLabel ?? 'map position'}` : 'Location unknown: transport cannot be estimated; the call agent asks where the dealer dispatches from.'}</div>
              {editable && !st.quotes.some((q) => q.dealer.dealerId === d.dealerId) && <> <button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => void remove.run(d.dealerId)}>Remove</button></>}
            </li>
          ))}
        </ul>
        {editable && dealers.some((d) => d.phoneE164 && (d.onWhatsApp === null || d.onWhatsApp === undefined)) && (
          <div className={s.actions}>
            <button className={`${s.btn} ${s.sec} ${s.sm}`} disabled={checkWa.busy} onClick={() => void checkWa.run()}>{checkWa.busy ? 'Checking…' : 'Check WhatsApp'}</button>
            <span className={`${s.small} ${s.muted}`}>Looks up the numbers through your linked WhatsApp. No message is sent.</span>
          </div>
        )}
        <ErrorBox error={checkWa.error} />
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
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const e164 = toE164(phone);
    if (!e164) { setPhoneError('Enter a 10-digit Indian mobile number, or the full number with + and country code.'); return; }
    setPhoneError(null);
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
      {phoneError && <p className={s.small} role="alert"><Tag kind="warn">{phoneError}</Tag></p>}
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
  const [formError, setFormError] = useState<string | null>(null);
  const limitProblems = (): string[] => req.lines.flatMap((l) => {
    const t = lines[l.lineId].target.trim();
    const w = lines[l.lineId].walk.trim();
    if (!t || !w) return [`${l.itemName}: enter both a target and a walk-away price`];
    if (!(Number(t) > 0) || !(Number(w) > 0)) return [`${l.itemName}: prices must be more than ₹0`];
    if (Number(w) < Number(t)) return [`${l.itemName}: walk-away (₹${w}) must be at least the target (₹${t})`];
    return [];
  });
  const save = useAction(async () => {
    const problems = limitProblems();
    setFormError(problems.length ? problems.join('. ') : null);
    if (problems.length) return;
    const paise = (r: string): number => Math.round(Number(r) * 100);
    await api.put(`/cases/${caseId}/mandate`, {
      lines: Object.fromEntries(req.lines.map((l) => [l.lineId, { targetPaise: paise(lines[l.lineId].target), walkAwayPaise: paise(lines[l.lineId].walk) }])),
      maxDeliveryDays: maxDays ? Number(maxDays) : null, allowCalls, freightRatePaisePerKm: rate ? paise(rate) : null,
    });
    await reload();
  });
  const editable = st.status === 'sourcing' || st.status === 'deciding';
  const blockers = [
    ...(!Object.keys(st.dealers).length ? ['add at least one dealer'] : []),
    ...(!m ? ['save your limits'] : []),
  ];
  return (
    <section className={s.panel}>
      <h2>Your negotiation limits</h2>
      <p className={s.muted}>FindMyDeal counters at your target price and never agrees above your walk-away price. These are never shown to dealers.</p>
      <p className={s.small}><strong>Target</strong> is the price you hope to pay. <strong>Walk-away</strong> is the most you would pay; above it, FindMyDeal stops negotiating. Both are needed for every item.</p>
      <form noValidate onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
        <div className={`${s.tblWrap} ${s.cardsWrap}`}>
          <table className={s.tbl}>
            <thead><tr><th>Item</th><th className={s.num}>Quantity</th><th>Target price per unit (₹)</th><th>Walk-away price per unit (₹)</th></tr></thead>
            <tbody>
              {req.lines.map((l) => (
                <tr key={l.lineId}>
                  <th scope="row">{l.itemName}</th><td data-label="Quantity" className={s.num}>{l.quantity} {l.unit}</td>
                  <td data-label="Target price per unit (₹)"><input className={s.input} type="number" min={0} step={0.01} required disabled={!editable} aria-label={`Target price per unit for ${l.itemName}`} value={lines[l.lineId].target} onChange={(e) => setLines({ ...lines, [l.lineId]: { ...lines[l.lineId], target: e.target.value } })} /></td>
                  <td data-label="Walk-away price per unit (₹)"><input className={s.input} type="number" min={0} step={0.01} required disabled={!editable} aria-label={`Walk-away price per unit for ${l.itemName}`} value={lines[l.lineId].walk} onChange={(e) => setLines({ ...lines, [l.lineId]: { ...lines[l.lineId], walk: e.target.value } })} /></td>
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
        {formError && <div className={`${s.alert} ${s.alertBad}`} role="alert">{formError}</div>}
        <ErrorBox error={save.error} />
        <div className={s.actions}>
          {editable && <button className={s.btn} disabled={save.busy}>{save.busy ? 'Saving…' : 'Save limits'}</button>}
          <span className={s.spacer} />
          {blockers.length > 0 && <span className={`${s.small} ${s.muted}`}>To continue: {blockers.join(' and ')}.</span>}
          <button type="button" className={`${s.btn} ${s.sec}`} disabled={blockers.length > 0} onClick={() => goTo(3)}>Continue to quotes</button>
        </div>
      </form>
    </section>
  );
}
