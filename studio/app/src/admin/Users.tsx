// The Users page (/admin/users): stat cards, search, the filter chips (plan, signed up, source, activity, each with the
// count it would give), one table sorted by a column; and a person's page (/admin/users/<id>) with the admin's actions.
import { useContext, useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import {
  bytes, compPro, date, dateTime, getUser, listUsers, money, planLabel, resetAllowance, suspend, unsuspend, usd,
  capName, historyText, modelName, ACTION_NAMES, type AdminUserDetail, type UserList,
} from './adminApi';
import { ACTIVITY_CHIPS, filtersFromSearch, PLAN_CHIPS, SIGNED_CHIPS, userHref, usersHref, withFilter, withSort, type Sort, type UserFilters } from './adminRoute';
import { BarList, ColumnChart } from './charts';
import { ChipGroup, Go, Link } from './nav';
import { PageHead, Stat, Stats, type OnError } from './ui';

const SORT_NAMES: Record<Sort, string> = { created: 'Joined', last_active: 'Active', ai_period: 'AI now', ai_all: 'AI total', storage: 'Storage' };
const SORT_TIPS: Record<Sort, string> = {
  created: 'When they signed up', last_active: 'Last time they used Shawarma', ai_period: 'AI cost this allowance period, of their allowance',
  ai_all: 'AI cost since they joined', storage: 'Their files: samples and exports',
};

export function Users(props: { search: string; onError: OnError }) {
  const f = filtersFromSearch(props.search);
  const go = useContext(Go);
  const [q, setQ] = useState(f.q);
  const [list, setList] = useState<UserList | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setQ(f.q); }, [f.q]);
  useEffect(() => {
    let live = true;
    setError(null);
    listUsers(props.search).then((r) => { if (live) setList(r); }, (e) => props.onError(e, setError));
    return () => { live = false; };
  }, [props.search]);
  const sources = Object.keys(list?.counts.source ?? {}).filter((k) => k !== 'all' && k !== 'direct').map((k) => [k, k] as const);
  const sortTh = (sort: Sort) => {
    const on = f.sort === sort;
    return (
      <th aria-sort={on ? (f.dir === 'asc' ? 'ascending' : 'descending') : undefined} title={SORT_TIPS[sort]}>
        <Link to={usersHref(withSort(f, sort))} className={`admin-sort${on ? ' on' : ''}`}>
          {SORT_NAMES[sort]}<span className="admin-sort-dir" aria-hidden="true">{on ? (f.dir === 'asc' ? '↑' : '↓') : ''}</span>
        </Link>
      </th>
    );
  };
  const open = (e: MouseEvent<HTMLTableRowElement>, id: string) => {
    // the email is the row's link (keyboard and new tab); a click anywhere else on the row follows it too
    if ((e.target as HTMLElement).closest('a, button')) return;
    go(userHref(id, f));
  };
  const first = list ? (list.page - 1) * list.pageSize : 0;
  return (
    <section className="admin-section">
      <PageHead title="Users" sub="Everyone with an account. Open a row for their page and actions." />
      {list && (
        <Stats>
          <Stat label="Users" value={list.counts.plan.all ?? 0} note={`${list.counts.signed['7'] ?? 0} new in 7 days`} />
          <Stat label="Paying" value={(list.counts.plan.pro ?? 0) + (list.counts.plan.studio ?? 0) + (list.counts.plan.cancelling ?? 0) + (list.counts.plan.past_due ?? 0)} note={`${list.counts.plan.trial ?? 0} on a trial`} />
          <Stat label="Comp" value={list.counts.plan.comp ?? 0} note="free Pro by hand" />
          <Stat label="Active" value={list.counts.activity.active7 ?? 0} note="in the last 7 days" />
        </Stats>
      )}
      <form className="admin-search" role="search" onSubmit={(e) => { e.preventDefault(); go(usersHref(withFilter(f, { q }))); }}>
        <input type="search" aria-label="Search by email or name" placeholder="Search by email or name" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="submit" className="btn btn-primary">Search</button>
      </form>
      <div className="admin-filters">
        <ChipGroup label="Plan" chips={PLAN_CHIPS} value={f.plan} counts={list?.counts.plan} href={(v) => usersHref(withFilter(f, { plan: v }))} />
        <ChipGroup label="Signed up" chips={SIGNED_CHIPS} value={f.signed} counts={list?.counts.signed} href={(v) => usersHref(withFilter(f, { signed: v }))} allLabel="All time" />
        <ChipGroup label="Source" chips={[...sources, ['direct', 'Direct']]} value={f.source} counts={list?.counts.source} href={(v) => usersHref(withFilter(f, { source: v }))} />
        <ChipGroup label="Activity" chips={ACTIVITY_CHIPS} value={f.activity} counts={list?.counts.activity} href={(v) => usersHref(withFilter(f, { activity: v }))} allLabel="Any" />
      </div>
      {error && <p role="alert" className="err-text">{error}</p>}
      {list && (
        <>
          <p className="admin-count" aria-live="polite">{list.total === 1 ? '1 person' : `${list.total} people`}</p>
          <div className="admin-card"><table className="admin-table adm-facts">
            <thead><tr><th>Email</th><th>Plan</th><th title="When the trial ends">Trial</th>{sortTh('created')}<th title="The link they signed up through">Source</th>{sortTh('last_active')}{sortTh('ai_period')}{sortTh('ai_all')}{sortTh('storage')}</tr></thead>
            <tbody>
              {list.users.map((u) => (
                <tr key={u.id} className="admin-row" onClick={(e) => open(e, u.id)}>
                  <td><Link to={userHref(u.id, f)} className="admin-link">{u.email}</Link>{u.suspendedAt && <span className="admin-flag">Suspended</span>}{u.name && <span className="admin-name">{u.name}</span>}</td>
                  <td>{planLabel(u)}</td>
                  <td data-label="Trial">{date(u.trialEnd)}</td>
                  <td data-label="Signed up">{dateTime(u.createdAt)}</td>
                  <td data-label="Source">{u.signupSource ?? '-'}</td>
                  <td data-label="Active">{dateTime(u.lastActiveAt)}</td>
                  <td data-label="AI now">{usd(u.spentPeriodUsd)} / {usd(u.allowanceUsd)}</td>
                  <td data-label="AI total">{usd(u.spentAllTimeUsd)}</td>
                  <td data-label="Storage">{bytes(u.storageBytes)}</td>
                </tr>
              ))}
              {list.users.length === 0 && <tr><td colSpan={9} className="admin-empty">No users match.</td></tr>}
            </tbody>
          </table></div>
          {list.total > list.pageSize && (
            <nav className="admin-pages" aria-label="Pages">
              <span>{first + 1}–{first + list.users.length} of {list.total}</span>
              {list.page > 1 ? <Link to={usersHref({ ...f, page: list.page - 1 })} className="btn btn-outline">Previous</Link> : null}
              {first + list.users.length < list.total ? <Link to={usersHref({ ...f, page: list.page + 1 })} className="btn btn-outline">Next</Link> : null}
            </nav>
          )}
        </>
      )}
    </section>
  );
}

/** /admin/users/<id>: one person, with the admin's actions. The back link keeps the list's filters. */
export function UserPage(props: { id: string; filters: UserFilters; onError: OnError }) {
  const [u, setU] = useState<AdminUserDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => { setU(null); getUser(props.id).then(setU, (e) => props.onError(e, setError)); }, [props.id]);
  const act = async (fn: () => Promise<AdminUserDetail>) => {
    setBusy(true);
    setError(null);
    try { setU(await fn()); } catch (e) { props.onError(e, setError); } finally { setBusy(false); }
  };
  const back = <Link to={usersHref(props.filters)} className="admin-back">← Users</Link>;
  if (!u) return <section className="admin-section">{back}{error && <p role="alert" className="err-text">{error}</p>}</section>;
  const renews = u.planKind === 'trial' ? ['Trial ends', u.trialEnd] : u.planKind === 'comp' ? ['Comp until', u.compUntil]
    : u.planKind === 'cancelling' ? [`${u.plan === 'studio' ? 'Studio' : 'Pro'} ends`, u.periodEnd] : u.plan !== 'free' ? ['Renews', u.periodEnd] : null;
  return (
    <section className="admin-section admin-user" aria-label={`User ${u.email}`}>
      {back}
      <header className="admin-user-head">
        <div className="admin-user-who">
          <h2>{u.email}</h2>
          <span className={`admin-badge plan-${u.planKind ?? u.plan}`}>{planLabel(u)}</span>
          {u.suspendedAt && <span className="admin-flag">Suspended</span>}
        </div>
        <dl className="admin-meta">
          {u.name && <div><dt>Name</dt><dd>{u.name}</dd></div>}
          <div><dt>Joined</dt><dd>{date(u.createdAt)}</dd></div>
          <div><dt>Source</dt><dd>{u.signupSource ?? 'Direct'}</dd></div>
          <div><dt>Last active</dt><dd>{dateTime(u.lastActiveAt)}</dd></div>
          {renews && <div><dt>{renews[0]}</dt><dd>{date(renews[1])}</dd></div>}
          {u.suspendedAt && <div><dt>Suspended</dt><dd>{date(u.suspendedAt)}{u.suspendedReason ? `: ${u.suspendedReason}` : ''}</dd></div>}
          <div title="The tag this person's lines carry in the server logs"><dt>Log tag</dt><dd><code>{u.logHash}</code></dd></div>
        </dl>
        {error && <p role="alert" className="err-text">{error}</p>}
        <UserActions u={u} busy={busy} until={until} setUntil={setUntil} reason={reason} setReason={setReason} act={act} />
      </header>

      <div className="admin-panel">
        <h3>AI this period: {usd(u.spentPeriodUsd)} of {usd(u.allowanceUsd)} ({u.usedPercent ?? 0}%){u.period.trial ? ', trial' : ''}</h3>
        <p className="admin-dim">{date(u.period.start)} to {date(u.period.end)}, {usd(u.spentAllTimeUsd)} all time</p>
        <ColumnChart label={`AI cost per day, ${date(u.period.start)} to today`} format={usd}
          columns={u.period.daily.map((d) => ({ key: d.day, label: d.day.slice(5), values: [d.costUsd] }))} empty="No AI use this period." />
        <div className="admin-split">
          <div>
            <h4>By model</h4>
            <BarList label="AI cost by model this period" format={usd} empty="No AI use this period."
              bars={u.period.byModel.map((m) => ({ key: m.model, label: modelName(m.model), value: m.costUsd, note: `${m.replies} ${m.replies === 1 ? 'call' : 'calls'}` }))} />
          </div>
          <div>
            <h4>Limits and settings</h4>
            <ul className="admin-plain">
              {u.capHits.length === 0 ? <li className="admin-empty">No cap hits in 90 days.</li>
                : u.capHits.map((c) => <li key={c.kind}>{capName(c.kind)}: {c.count} in 90 days, last {date(c.lastAt)}</li>)}
              <li>Always use the best model: {u.alwaysBest.on ? (u.alwaysBest.applies ? 'On' : 'On, not applied (not on paid Pro)') : 'Off'}</li>
            </ul>
          </div>
        </div>
      </div>

      <div className="admin-panel">
        <h3>History</h3>
        {u.history.length === 0 ? <p className="admin-empty">Nothing recorded yet.</p> : (
          <ol className="admin-timeline" aria-label="History, newest first">
            {u.history.map((h, i) => <li key={i}><time dateTime={h.at}>{dateTime(h.at)}</time><span>{historyText(h)}</span></li>)}
          </ol>
        )}
      </div>

      <div className="admin-panel">
        <h3>Projects ({u.projects.length})</h3>
        {u.projects.length === 0 ? <p className="admin-empty">No projects.</p> : (
          <div className="admin-card"><table className="admin-table">
            <thead><tr><th>Name</th><th>Last edited</th><th>Files</th><th>Shared</th></tr></thead>
            <tbody>{u.projects.map((p) => (
              <tr key={p.id}><td>{p.name}</td><td>{dateTime(p.updatedAt)}</td><td>{bytes(p.bytes)}</td>
                <td>{p.share === 'live' ? 'Shared' : p.share === 'stopped' ? 'Stopped' : p.share === 'taken_down' ? 'Taken down' : '-'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
        {(u.payments.tracks ?? []).length > 0 && (
          <div className="admin-card"><table className="admin-table">
            <thead><tr><th>Track paid for</th><th>Bought</th><th>Paid (before tax)</th><th>Order</th><th>Refunded</th></tr></thead>
            <tbody>{(u.payments.tracks ?? []).map((t) => (
              <tr key={t.orderId}><td>{t.track}{t.slug ? '' : ' (deleted)'}</td><td>{date(t.paidAt)}</td><td>{money(t.currency, t.amount)}</td><td>{t.orderId}</td><td>{t.refunded ? 'Yes' : 'No'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      <div className="admin-panel">
        <h3>Payments</h3>
        {u.payments.subscription ? (
          <dl className="admin-facts">
            <dt>Subscription</dt><dd>{u.payments.subscription.plan === 'pro' ? 'Pro' : u.payments.subscription.plan === 'studio' ? 'Studio' : u.payments.subscription.plan}{u.payments.subscription.interval ? `, ${u.payments.subscription.interval === 'year' ? 'yearly' : 'monthly'}` : ''} (Polar: {u.payments.subscription.status}{u.payments.subscription.cancelAtPeriodEnd ? ', cancels at period end' : ''})</dd>
            <dt>Period</dt><dd>{date(u.payments.subscription.periodStart)} to {date(u.payments.subscription.periodEnd)}</dd>
            {u.payments.subscription.trialEnd && <><dt>Trial ended</dt><dd>{date(u.payments.subscription.trialEnd)}</dd></>}
          </dl>
        ) : <p className="admin-empty">No subscription{u.compUntil ? ` (Pro comped until ${date(u.compUntil)})` : ''}.</p>}
        {u.payments.topUps.length > 0 && (
          <div className="admin-card"><table className="admin-table">
            <thead><tr><th>Top-up</th><th>Bought</th><th>Paid</th><th>Used</th><th>Refunded</th></tr></thead>
            <tbody>{u.payments.topUps.map((t) => (
              <tr key={t.id}><td>{/^\d/.test(t.pack) ? `$${t.pack}` : `${t.pack} pass`}</td><td>{date(t.createdAt)}</td><td>{usd(t.priceUsd)}</td><td>{usd(t.usedUsd)} of {usd(t.creditUsd)}</td><td>{t.refunded ? 'Yes' : 'No'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      <div className="admin-panel">
        <h3>Shared tracks ({u.shares.length})</h3>
        {u.shares.length === 0 ? <p className="admin-empty">Nothing shared.</p> : (
          <div className="admin-card"><table className="admin-table">
            <thead><tr><th>Track</th><th>Plays</th><th>Remixes</th><th>Reports</th><th>Shared</th></tr></thead>
            <tbody>{u.shares.map((x) => (
              <tr key={x.id}>
                <td>{x.live ? <a href={`/s/${x.id}`} target="_blank" rel="noopener">{x.name}</a> : x.name}{x.takenDown ? ' · taken down' : x.live ? '' : ' · stopped'}</td>
                <td>{x.plays}</td><td>{x.remixes}</td>
                <td>{x.reports}{x.lastReport ? <span className="admin-dim"> “{x.lastReport}”</span> : null}</td><td>{date(x.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      <div className="admin-panel">
        <h3>Audit log</h3>
        <AuditList audit={u.audit} />
      </div>
    </section>
  );
}

/** Comp Pro (a date), End comp, Suspend (a reason, confirmed), Unsuspend, Reset allowance (confirmed). */
function UserActions(props: {
  u: AdminUserDetail; busy: boolean; until: string; setUntil(v: string): void; reason: string; setReason(v: string): void;
  act(fn: () => Promise<AdminUserDetail>): Promise<void>;
}) {
  const { u, busy, act } = props;
  const [notify, setNotify] = useState(true);
  const [note, setNote] = useState('');
  return (
    <div className="admin-actions">
      <form onSubmit={(e) => { e.preventDefault(); if (props.until) void act(() => compPro(u.id, props.until, { notify, note })); }}>
        <label>Comp Pro until <input type="date" value={props.until} onChange={(e) => props.setUntil(e.target.value)} required /></label>
        <button type="submit" className="btn btn-outline" disabled={busy}>Comp Pro</button>
        {u.compUntil && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void act(() => compPro(u.id, null))}>End comp</button>}
        <label className="switch-row admin-switch">Email them that Pro is on <input type="checkbox" switch="" role="switch" checked={notify} onChange={(e) => setNotify(e.target.checked)} /></label>
        {notify && <label className="admin-comp-note">Note in the email <input type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="optional" /></label>}
      </form>
      {u.suspendedAt
        ? <div><button type="button" className="btn btn-outline" disabled={busy} onClick={() => void act(() => unsuspend(u.id))}>Unsuspend</button></div>
        : (
          <form onSubmit={(e) => { e.preventDefault(); if (window.confirm(`Suspend ${u.email}? They are signed out everywhere and can't sign in.`)) void act(() => suspend(u.id, props.reason.trim())); }}>
            <label>Reason <input type="text" maxLength={200} value={props.reason} onChange={(e) => props.setReason(e.target.value)} placeholder="optional" /></label>
            <button type="submit" className="btn btn-outline danger" disabled={busy}>Suspend</button>
          </form>
        )}
      <div>
        <button type="button" className="btn btn-outline" disabled={busy} onClick={() => { if (window.confirm(`Reset ${u.email}'s AI allowance for this period?`)) void act(() => resetAllowance(u.id)); }}>Reset allowance</button>
      </div>
    </div>
  );
}

function AuditList(props: { audit: AdminUserDetail['audit'] }): ReactNode {
  if (props.audit.length === 0) return <p className="admin-empty">No admin actions yet.</p>;
  return (
    <ul className="admin-audit">
      {props.audit.map((a) => <li key={a.id}><time>{dateTime(a.createdAt)}</time> {ACTION_NAMES[a.action] ?? a.action.replace(/_/g, ' ')}, by {a.adminEmail}</li>)}
    </ul>
  );
}
