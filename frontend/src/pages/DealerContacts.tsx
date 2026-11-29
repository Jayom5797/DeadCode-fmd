import { useEffect, useState } from 'react';
import { api } from '../api';
import { navigate } from '../App';
import { ErrorBox, Tag, useAction } from '../components';
import { when } from '../format';
import { IconArrow, IconRefresh } from '../icons';
import type { CaseDealer, CaseView } from '../types';
import s from '../ui.module.css';

const SOURCE_LABEL: Record<string, string> = { openStreetMap: 'OpenStreetMap', googlePlaces: 'Google Maps', buyer: 'Added by you' };

interface PurchaseInfo { readonly caseId: string; readonly openedAt: string; readonly items: string[] }
interface Contact { readonly dealer: CaseDealer; readonly purchase: PurchaseInfo }

/** Every dealer added to any of the buyer's purchases, one card each (read-only; uses the existing case endpoints). */
export function DealerContacts() {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [failed, setFailed] = useState(0);
  const load = useAction(async () => {
    const cases = await api.get<{ caseId: string; openedAt: string }[]>('/cases');
    const views = await Promise.all(cases.map(async (c) => {
      try { return { c, v: await api.get<CaseView>(`/cases/${c.caseId}`) }; } catch { return { c, v: null }; }
    }));
    setFailed(views.filter((x) => !x.v).length);
    setContacts(views.flatMap(({ c, v }) => {
      if (!v) return [];
      const st = v.state;
      const purchase: PurchaseInfo = {
        caseId: c.caseId, openedAt: c.openedAt,
        items: st.lineOrder.map((id) => { const l = st.lines[id]; return `${l.quantity ?? '?'}${l.unit ? ` ${l.unit}` : ''} × ${l.item.itemName}`; }),
      };
      return Object.values(st.dealers).map((dealer) => ({ dealer, purchase }));
    }));
  });
  useEffect(() => { void load.run(); }, []);

  return (
    <section aria-labelledby="dealer-contacts">
      <div className={s.sectionHead}>
        <h2 id="dealer-contacts">Dealer contacts</h2>
        {!!contacts?.length && <span className={`${s.tag} ${s.gray}`}>{contacts.length}</span>}
        <span className={s.spacer} />
        <button className={`${s.btn} ${s.sec} ${s.sm}`} disabled={load.busy} onClick={() => void load.run()}><IconRefresh />{load.busy ? 'Loading…' : 'Refresh'}</button>
      </div>
      <ErrorBox error={load.error} />
      {contacts === null && !load.error && <p className={s.muted}>Loading dealers…</p>}
      {contacts?.length === 0 && <div className={s.empty}>No dealers yet. Add dealers in a purchase's Dealers step.</div>}
      {!!contacts?.length && (
        <ul className={`${s.list} ${s.cardGrid}`}>
          {contacts.map(({ dealer: d, purchase: p }) => (
            <li key={`${p.caseId}-${d.dealerId}`}>
              <article className={`${s.pCard} ${s.cCard}`} aria-label={d.name}>
                <span className={s.pCardTop}>
                  <span className={s.contactAvatar} aria-hidden="true">{d.name.trim().charAt(0).toUpperCase() || '?'}</span>
                  <Tag kind="gray">{SOURCE_LABEL[d.source] ?? d.source}</Tag>
                </span>
                <span className={s.pCardTitle}>{d.name}</span>
                <span className={`${s.small} ${s.muted}`}>{d.city} · GST state {d.stateCode}{d.address ? ` · ${d.address}` : ''}</span>
                <div className={s.cPhone}>
                  {d.phoneE164 ? (
                    <>
                      <a className={s.contactTel} href={`tel:${d.phoneE164}`}>{d.phoneE164}</a>
                      <a className={s.evBtn} href={`https://wa.me/${d.phoneE164.replace(/\D/g, '')}`} target="_blank" rel="noreferrer noopener">WhatsApp</a>
                    </>
                  ) : <Tag kind="warn">No phone number</Tag>}
                </div>
                <div className={s.cPurchase}>
                  <div className={s.eyebrow}>Purchase</div>
                  <div className={`${s.mono} ${s.cCaseId}`}>{p.caseId}</div>
                  <div className={`${s.small} ${s.muted}`}>Started {when(p.openedAt)}</div>
                  {p.items.length > 0 && <ul className={s.contactItems} aria-label="Items">{p.items.map((it) => <li key={it}>{it}</li>)}</ul>}
                  <button className={`${s.btn} ${s.sec} ${s.sm} ${s.cOpen}`} onClick={() => navigate(`/cases/${p.caseId}`)}>Open purchase<IconArrow /></button>
                </div>
              </article>
            </li>
          ))}
        </ul>
      )}
      {failed > 0 && <p className={`${s.small} ${s.muted}`}>{failed} purchase{failed === 1 ? '' : 's'} could not be loaded. Press Refresh to try again.</p>}
    </section>
  );
}
