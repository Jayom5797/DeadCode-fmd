import { FormEvent, useEffect, useState } from 'react';
import { api } from '../api';
import { navigate } from '../App';
import { ErrorBox, useAction, Waves } from '../components';
import { GST_STATES, when } from '../format';
import { IconArrow, IconBag, IconPin, IconShield } from '../icons';
import type { CaseState } from '../types';
import s from '../ui.module.css';

const PROFILE_KEY = 'fmd.profile';

export function CasesPage() {
  const [cases, setCases] = useState<{ caseId: string; openedAt: string }[] | null>(null);
  const load = useAction(async () => setCases(await api.get('/cases')));
  useEffect(() => { void load.run(); }, []);
  const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null') as { businessName: string; city: string; stateCode: string } | null;
  const [businessName, setBusinessName] = useState(saved?.businessName ?? '');
  const [city, setCity] = useState(saved?.city ?? '');
  const [stateCode, setStateCode] = useState(saved?.stateCode ?? '27');
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locError, setLocError] = useState<string | null>(null);
  const locate = (): void => {
    setLocError(null);
    if (!navigator.geolocation) { setLocError('This browser cannot share location.'); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => setLocation({ lat: Number(p.coords.latitude.toFixed(5)), lng: Number(p.coords.longitude.toFixed(5)) }),
      () => setLocError('Location was not shared. You can still add dealers yourself.'),
      { timeout: 10_000 },
    );
  };
  const open = useAction(async () => {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ businessName, city, stateCode }));
    const c = await api.post<CaseState>('/cases', { businessName, city, stateCode, location });
    navigate(`/cases/${c.caseId}`);
  });
  const submit = (e: FormEvent): void => { e.preventDefault(); void open.run(); };

  return (
    <>
      <section className={`${s.heroBg} ${s.heroCard}`} aria-labelledby="new-purchase">
        <div className={s.eyebrow}>Start new purchase</div>
        <h1 id="new-purchase" className={s.heroTitle}>Tell me what you need</h1>
        <p className={s.heroSub}>First, where should the goods be delivered? GST and nearby dealers depend on it.</p>
        <form onSubmit={submit} className={`${s.glass} ${s.prompt}`}>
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
          <div className={s.promptRow}>
            <button type="button" className={`${s.pill} ${location ? s.pillOn : ''}`} onClick={locate}><IconPin />{location ? `Location set (${location.lat}, ${location.lng})` : 'Use my shop location'}</button>
            {locError && <span className={`${s.small} ${s.muted}`}>{locError}</span>}
            <span className={s.spacer} />
            <button className={s.btn} disabled={open.busy}>{open.busy ? 'Starting…' : 'Start purchase'}</button>
          </div>
          <ErrorBox error={open.error} />
        </form>
        <div className={s.trustNote}><IconShield />No order is placed and no money moves without your action.</div>
        <Waves />
      </section>

      <section aria-labelledby="my-purchases">
        <div className={s.sectionHead}>
          <h2 id="my-purchases">My purchases</h2>
          {!!cases?.length && <span className={`${s.tag} ${s.gray}`}>{cases.length}</span>}
        </div>
        <ErrorBox error={load.error} />
        {cases === null && !load.error && <p className={s.muted}>Loading…</p>}
        {cases?.length === 0 && <div className={s.empty}>No purchases yet.</div>}
        {!!cases?.length && <PurchaseCards cases={cases} grid />}
      </section>
    </>
  );
}

/** Purchase cards: a grid on the home page, a column in the workspace sidebar. */
export function PurchaseCards({ cases, currentId, grid = false }: { cases: { caseId: string; openedAt: string }[]; currentId?: string; grid?: boolean }) {
  return (
    <ul className={`${s.list} ${grid ? s.cardGrid : s.wsListItems}`}>
      {cases.map((c) => (
        <li key={c.caseId}>
          <button className={`${s.pCard} ${c.caseId === currentId ? s.pCardOn : ''}`} aria-current={c.caseId === currentId ? 'page' : undefined} onClick={() => navigate(`/cases/${c.caseId}`)}>
            <span className={s.pCardTop}><span className={s.pCardIcon}><IconBag /></span><span className={s.pCardArrow}><IconArrow /></span></span>
            <span className={s.pCardTitle}>Open purchase</span>
            <span className={`${s.small} ${s.muted}`}>Started {when(c.openedAt)}</span>
            <span className={`${s.mono} ${s.muted}`}>{c.caseId}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
