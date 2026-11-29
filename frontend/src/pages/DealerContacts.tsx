import { useEffect, useState } from 'react';
import { api } from '../api';
import { navigate } from '../App';
import { ErrorBox, Tag, useAction } from '../components';
import { when } from '../format';
import { IconArrow } from '../icons';
import type { CaseView } from '../types';
import s from '../ui.module.css';

const SOURCE_LABEL: Record<string, string> = { openStreetMap: 'OpenStreetMap', googlePlaces: 'Google Maps', buyer: 'Added by you' };

interface PurchaseRow { readonly caseId: string; readonly openedAt: string; readonly view: CaseView | null }

/** Every dealer added to any of the buyer's purchases, grouped by purchase (read-only; uses the existing case endpoints). */
export function DealerContacts() {
  const [rows, setRows] = useState<PurchaseRow[] | null>(null);
  const load = useAction(async () => {
    const cases = await api.get<{ caseId: string; openedAt: string }[]>('/cases');
    setRows(await Promise.all(cases.map(async (c) => {
      try { return { ...c, view: await api.get<CaseView>(`/cases/${c.caseId}`) }; } catch { return { ...c, view: null }; }
    })));
  });
  useEffect(() => { void load.run(); }, []);

  const withDealers = (rows ?? []).filter((r) => r.view && Object.keys(r.view.state.dealers).length > 0);
  const total = withDealers.reduce((n, r) => n + Object.keys(r.view!.state.dealers).length, 0);
  const failed = (rows ?? []).filter((r) => !r.view).length;

  return (
    <section className={s.panel} aria-labelledby="dealer-contacts">
      <div className={s.contactsHead}>
        <h2 id="dealer-contacts">Dealer contacts</h2>
        {total > 0 && <span className={`${s.tag} ${s.gray}`}>{total}</span>}
        <span className={s.spacer} />
        <button className={`${s.btn} ${s.sec} ${s.sm}`} disabled={load.busy} onClick={() => void load.run()}>{load.busy ? 'Loading…' : 'Refresh'}</button>
      </div>
      <p className={`${s.small} ${s.muted}`}>Dealers added to your purchases. FindMyDeal messages them from your linked WhatsApp only after you approve it inside a purchase.</p>
      <ErrorBox error={load.error} />
      {rows === null && !load.error && <p className={s.muted}>Loading dealers…</p>}
      {rows !== null && withDealers.length === 0 && <div className={s.empty}>No dealers yet. Add dealers in a purchase's Dealers step.</div>}
      {withDealers.map((r) => <PurchaseContacts key={r.caseId} row={r} />)}
      {failed > 0 && <p className={`${s.small} ${s.muted}`}>{failed} purchase{failed === 1 ? '' : 's'} could not be loaded. Press Refresh to try again.</p>}
    </section>
  );
}

function PurchaseContacts({ row }: { row: PurchaseRow }) {
  const st = row.view!.state;
  const dealers = Object.values(st.dealers);
  return (
    <article className={s.contactGroup} aria-label={`Purchase ${row.caseId}`}>
      <header className={s.contactGroupHead}>
        <div className={s.contactGroupId}>
          <div className={s.eyebrow}>Purchase</div>
          <div className={s.contactCaseId}>{row.caseId}</div>
          <div className={`${s.small} ${s.muted}`}>Started {when(row.openedAt)} · {st.buyer.businessName}, {st.buyer.city}</div>
        </div>
        <button className={`${s.btn} ${s.sec} ${s.sm}`} onClick={() => navigate(`/cases/${row.caseId}`)}>Open purchase<IconArrow /></button>
      </header>
      {st.lineOrder.length > 0 && (
        <ul className={s.contactItems} aria-label="Items">
          {st.lineOrder.map((id) => {
            const l = st.lines[id];
            return <li key={id}>{l.quantity ?? '?'}{l.unit ? ` ${l.unit}` : ''} × {l.item.itemName}</li>;
          })}
        </ul>
      )}
      <ul className={s.contactList}>
        {dealers.map((d) => (
          <li key={d.dealerId} className={s.contact}>
            <span className={s.contactAvatar} aria-hidden="true">{d.name.trim().charAt(0).toUpperCase() || '?'}</span>
            <div className={s.contactMain}>
              <strong className={s.contactName}>{d.name}</strong>
              <div className={`${s.small} ${s.muted}`}>{d.city} · GST state {d.stateCode}{d.address ? ` · ${d.address}` : ''}</div>
              <Tag kind="gray">{SOURCE_LABEL[d.source] ?? d.source}</Tag>
            </div>
            <div className={s.contactPhone}>
              {d.phoneE164 ? (
                <>
                  <a className={s.contactTel} href={`tel:${d.phoneE164}`}>{d.phoneE164}</a>
                  <a className={s.evBtn} href={`https://wa.me/${d.phoneE164.replace(/\D/g, '')}`} target="_blank" rel="noreferrer noopener">WhatsApp</a>
                </>
              ) : <Tag kind="warn">No phone number</Tag>}
            </div>
          </li>
        ))}
      </ul>
    </article>
  );
}
