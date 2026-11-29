import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import { navigate } from '../App';
import { ErrorBox, useAction } from '../components';
import { GST_STATES, when } from '../format';
import type { CaseState } from '../types';
import s from '../ui.module.css';

const PROFILE_KEY = 'fmd.profile';

export function CasesPage() {
  const [cases, setCases] = useState<{ caseId: string; openedAt: string }[] | null>(null);
  const load = useAction(async () => setCases(await api.get('/cases')));
  useEffect(() => { void load.run(); }, []);

  const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null') as { businessName: string; city: string; stateCode: string; address?: string } | null;
  const [businessName, setBusinessName] = useState(saved?.businessName ?? '');
  const [city, setCity] = useState(saved?.city ?? '');
  const [stateCode, setStateCode] = useState(saved?.stateCode ?? '27');
  const [address, setAddress] = useState(saved?.address ?? '');
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locationLabel, setLocationLabel] = useState<string | null>(null);
  const [locError, setLocError] = useState<string | null>(null);

  // Finds the typed area on OpenStreetMap; the result is shown so the buyer can check it is the right place.
  const find = useAction(async () => {
    setLocError(null);
    const hit = await api.post<{ lat: number; lng: number; label: string }>('/places/find', { query: `${address.trim()}, ${city.trim()}` });
    setLocation({ lat: Number(hit.lat.toFixed(5)), lng: Number(hit.lng.toFixed(5)) });
    setLocationLabel(hit.label);
  });

  // Device location: laptops often guess from the network and can be far off; the server checks it against the city and state.
  const locate = (): void => {
    setLocError(null);
    if (!navigator.geolocation) { setLocError('This browser cannot share location.'); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => { setLocation({ lat: Number(p.coords.latitude.toFixed(5)), lng: Number(p.coords.longitude.toFixed(5)) }); setLocationLabel(null); },
      () => setLocError('Location was not shared. Find your shop by address instead.'),
      { timeout: 10_000, enableHighAccuracy: true },
    );
  };
  const clearLocation = (): void => { setLocation(null); setLocationLabel(null); };

  const open = useAction(async () => {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ businessName, city, stateCode, address }));
    const c = await api.post<CaseState>('/cases', { businessName, city, stateCode, location, address: address.trim() || null, locationLabel });
    navigate(`/cases/${c.caseId}`);
  });
  const submit = (e: FormEvent): void => { e.preventDefault(); void open.run(); };

  return (
    <>
      <section className={s.panel}>
        <div className={s.eyebrow}>Start new purchase</div>
        <h1>Tell me what you need</h1>
        <p className={s.muted}>First, where should the goods be delivered? GST and nearby dealers depend on it.</p>
        <form onSubmit={submit}>
          <div className={s.grid3}>
            <div><label className={s.label} htmlFor="bn">Business name</label><input id="bn" className={s.input} required maxLength={120} value={businessName} onChange={(e) => setBusinessName(e.target.value)} /></div>
            <div><label className={s.label} htmlFor="city">City</label><input id="city" className={s.input} required maxLength={80} value={city} onChange={(e) => setCity(e.target.value)} /></div>
            <div>
              <label className={s.label} htmlFor="st">State (for GST)</label>
              <select id="st" className={s.input} value={stateCode} onChange={(e) => setStateCode(e.target.value)}>
                {GST_STATES.map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}
              </select>
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <label className={s.label} htmlFor="addr">Shop or delivery area (optional, used for nearby dealers and transport)</label>
            <div className={s.actions} style={{ marginTop: 0 }}>
              <input id="addr" className={s.input} style={{ maxWidth: 380 }} maxLength={200} placeholder="e.g. Navghar, Vasai East" value={address} onChange={(e) => { setAddress(e.target.value); clearLocation(); }} />
              <button type="button" className={`${s.btn} ${s.sec}`} disabled={find.busy || address.trim().length < 3 || !city.trim()} onClick={() => void find.run()}>{find.busy ? 'Finding…' : 'Find on map'}</button>
              <button type="button" className={`${s.btn} ${s.sec}`} onClick={locate}>Use this device's location</button>
            </div>
            {location && (
              <p className={s.small}>
                Location: <strong>{locationLabel ?? `device location (${location.lat}, ${location.lng})`}</strong>{' '}
                <a href={`https://www.openstreetmap.org/?mlat=${location.lat}&mlon=${location.lng}#map=15/${location.lat}/${location.lng}`} target="_blank" rel="noreferrer noopener">check on map</a>{' '}
                <button type="button" className={`${s.btn} ${s.sec} ${s.sm}`} onClick={clearLocation}>Clear</button>
                {!locationLabel && <span className={s.muted}> Device location on a laptop can be far off; it is checked against your city and state.</span>}
              </p>
            )}
            {locError && <p className={`${s.small} ${s.muted}`}>{locError}</p>}
            <ErrorBox error={find.error} />
          </div>
          <div className={s.actions}>
            <span className={s.spacer} />
            <button className={s.btn} disabled={open.busy}>{open.busy ? 'Starting…' : 'Start purchase'}</button>
          </div>
          <ErrorBox error={open.error} />
        </form>
      </section>

      <section className={s.panel}>
        <h2>My purchases</h2>
        <ErrorBox error={load.error} />
        {cases === null && !load.error && <p className={s.muted}>Loading…</p>}
        {cases?.length === 0 && <div className={s.empty}>No purchases yet.</div>}
        {!!cases?.length && (
          <ul className={s.list}>
            {cases.map((c) => (
              <li key={c.caseId}>
                <button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => navigate(`/cases/${c.caseId}`)}>Open</button>{' '}
                <span className={s.mono}>{c.caseId}</span> <span className={s.muted}>started {when(c.openedAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
