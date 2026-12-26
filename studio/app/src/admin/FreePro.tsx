// Free Pro (/admin/free-pro): Pro given for free. Two tabs: Offers (free Pro for a group with an end date and a
// last-day question; NamedTests.tsx) and Comps (the plain grants by hand: the list, a new one by address, End).
import { useContext, useState } from 'react';
import { addComp, compPro, getComps, type CompRow } from './adminApi';
import { NamedTests } from './NamedTests';
import { Go } from './nav';
import { EmptyRow, ErrorLine, How, PageHead, Panel, Tabs, day, useLoad, type LinkTo, type OnError } from './ui';

type View = 'offers' | 'comps';

export function CompsTable(props: { comps: CompRow[]; busy: boolean; Link: LinkTo; onEnd(c: CompRow): void }) {
  const { Link } = props;
  return (
    <div className="adm-scroll"><table className="admin-table">
      <thead><tr><th>Person</th><th>Pro until</th><th>Given by</th><th>Since</th><th /></tr></thead>
      <tbody>
        {props.comps.map((c) => (
          <tr key={c.userId}>
            <td><Link to={`/admin/users/${encodeURIComponent(c.userId)}`}>{c.email}</Link></td>
            <td>{day(c.until)}</td>
            <td className="adm-dim">{c.by}</td>
            <td className="adm-dim">{day(c.since)}</td>
            <td className="adm-right"><button type="button" className="btn btn-outline btn-sm" disabled={props.busy} onClick={() => props.onEnd(c)}>End</button></td>
          </tr>
        ))}
        {props.comps.length === 0 && <EmptyRow cols={5}>Nobody has a comp.</EmptyRow>}
      </tbody>
    </table></div>
  );
}

function Comps(props: { onError: OnError; Link: LinkTo }) {
  const [comps, error, setComps] = useLoad(getComps, props.onError);
  const [email, setEmail] = useState('');
  const [until, setUntil] = useState('');
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = (fn: () => Promise<CompRow[]>) => {
    setBusy(true); setErr(null);
    fn().then(setComps, (e) => props.onError(e, setErr)).finally(() => setBusy(false));
  };
  const end = (c: CompRow) => {
    if (!window.confirm(`End ${c.email}'s comp? They go back to Free now.`)) return;
    run(async () => { await compPro(c.userId, null); return getComps(); });
  };
  return (
    <>
      <ErrorLine error={error ?? err} />
      <Panel title="Give a comp">
        <form className="adm-form-row" onSubmit={(e) => { e.preventDefault(); if (email.trim() && until) run(async () => { const r = await addComp(email.trim(), until, notify); setEmail(''); return r; }); }}>
          <label>Email <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></label>
          <label>Pro until <input type="date" required value={until} onChange={(e) => setUntil(e.target.value)} /></label>
          <label className="adm-check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Email them</label>
          <button type="submit" className="btn btn-primary" disabled={busy || !email.trim() || !until}>Give Pro</button>
        </form>
      </Panel>
      {comps && <Panel title="Comps" meta={`${comps.length} running`}><CompsTable comps={comps} busy={busy} Link={props.Link} onEnd={end} /></Panel>}
    </>
  );
}

export function FreePro(props: { search: string; onError: OnError; Link: LinkTo }) {
  const go = useContext(Go);
  const asked = new URLSearchParams(props.search).get('tab');
  const view: View = asked === 'comps' ? 'comps' : 'offers';
  const setView = (v: View) => go(`/admin/free-pro${v === 'comps' ? '?tab=comps' : ''}`, true);
  return (
    <section className="admin-section">
      <PageHead title="Free Pro" sub="Give Pro for free. An offer ends on a set day and asks people to keep it." />
      <Tabs label="Free Pro" value={view} onChange={setView} tabs={[{ key: 'offers', label: 'Offers' }, { key: 'comps', label: 'Comps' }]} />
      {view === 'offers' ? <NamedTests search={props.search} onError={props.onError} Link={props.Link} /> : <Comps onError={props.onError} Link={props.Link} />}
      <How>
        {view === 'offers'
          ? <p>An offer is free Pro by hand with an end date. The person sees its name, the end date and the price from day 1, and one question on the last day: keep Pro, or go back to Free. Nobody is charged without their own checkout. The end date can’t be changed after the offer is made. The goals: 4 of 10 back on days 7 to 13 after joining, 2 of 10 pay.</p>
          : <p>A comp is Pro until a date, given by hand, with no question at the end: on that day the person goes back to Free. “Email them” sends one email that Pro is on. A person in an offer who gets a comp leaves the offer.</p>}
      </How>
    </section>
  );
}
