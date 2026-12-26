// AI spending's Budgets tab (was the Money tab): where the AI money goes, by who it was for (paying Pro, comped Pro, the trial,
// Free sign-ups, visitors without an account), and the daily budgets the operator sets: each budget's amount
// every day, extra money for today or a few days (a promotion, a bonus to spend), and what each has spent.
// Budgets reset at midnight UTC. Paying Pro has no daily budget: its own monthly allowance bounds it.
import { useEffect, useState, type FormEvent } from 'react';
import {
  addBoost, AUDIENCE_NAMES, AUDIENCES, cancelBoost, getMoney, setBudget, usd, type MoneyReport, type Pool, type PoolToday,
} from './adminApi';
import { BudgetGauge, ColumnChart, PartsBar } from './charts';

type OnError = (e: unknown, set: (m: string) => void) => void;

const POOL_TEXT: Record<Pool, { name: string; what: string }> = {
  visitor: { name: 'Visitors, no account', what: 'Tracks made before signing up.' },
  free: { name: 'Free sign-ups', what: 'The free AI replies everyone on Free gets.' },
  trial: { name: 'On the trial', what: 'Everyone on the 7-day Pro trial together.' },
  global: { name: 'Everyone not paying', what: 'The ceiling over the three above. Extra money on any of them raises it too.' },
};
const POOL_ORDER: Pool[] = ['visitor', 'free', 'trial', 'global'];
const QUICK = [1, 5, 20];
const dayName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The Money tab's first line: today's spend, tracks made before sign-up and chat turns (real ones, not model calls). */
export function todayHeadline(totalUsd: number, t: Pick<MoneyReport['today'], 'visitorTracks' | 'chatTurns'>): string {
  return `${usd(totalUsd)} on AI today, ${count(t.visitorTracks, 'track', 'tracks')} made before sign-up, ${count(t.chatTurns, 'chat turn', 'chat turns')}`;
}

/** What today's numbers count, with the model calls behind them and the house's own spend left out. */
export function todayNote(t: Pick<MoneyReport['today'], 'modelCalls' | 'houseUsd'>): string {
  const calls = AUDIENCES.reduce((a, k) => a + (t.modelCalls[k] ?? 0), 0);
  return `Today (UTC) by who it was for: ${count(calls, 'model call', 'model calls')} (a turn can make several). `
    + `Our own accounts spent ${usd(t.houseUsd)} and are not in these numbers. `
    + "Paying Pro is bounded by each person's monthly allowance, not by a daily budget.";
}

/** The machines' line: the `machine` kind split by machine, today and this month. */
export function machinesLine(m: MoneyReport['machines']): string | null {
  if (!m) return null;
  const more = m.today.library === undefined ? '' : `; library pages ${usd(m.today.library)} today, ${usd(m.month.library ?? 0)} this month; loop pack ${usd(m.today.loop ?? 0)} today, ${usd(m.month.loop ?? 0)} this month`;
  return `Automations: the daily track ${usd(m.today.daily)} today, ${usd(m.month.daily)} this month; come-back mail versions ${usd(m.today.comeback)} today, ${usd(m.month.comeback)} this month${more}.`;
}

export function Budgets(props: { onError: OnError }) {
  const [m, setM] = useState<MoneyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { getMoney().then(setM, (e) => props.onError(e, setError)); }, []);
  /** Runs a change; the server answers with the whole report, drawn at once. */
  const act = (run: () => Promise<MoneyReport>) => {
    setBusy(true);
    setError(null);
    run().then(setM, (e) => props.onError(e, setError)).finally(() => setBusy(false));
  };
  if (!m) return error ? <p role="alert" className="err-text">{error}</p> : null;
  // (`?? 0`: a server from before a kind existed does not send it)
  const todayTotal = AUDIENCES.reduce((a, k) => a + (m.today.byAudience[k] ?? 0), 0);
  const parts = (r: Record<string, number>) => AUDIENCES.map((k) => ({ key: k, name: AUDIENCE_NAMES[k], value: r[k] ?? 0, colour: `money-${k}` }));
  const mo = m.month;
  const overLimit = mo.worstCaseUsd > mo.limitUsd;
  return (
    <div className="admin-section">
      {error && <p role="alert" className="err-text">{error}</p>}
      <div className="admin-panel">
        <h2 title={todayNote(m.today)}>{todayHeadline(todayTotal, m.today)}</h2>
        <PartsBar label="Today's AI money by who it was for" parts={parts(m.today.byAudience)} format={usd} />
        {machinesLine(m.machines) && <p className="admin-dim" data-testid="money-machines">{machinesLine(m.machines)}</p>}
      </div>

      <h2>Daily budgets</h2>
      <p className="admin-note">Each resets at midnight UTC. When one is used up, its people see the sign-up or the trial, never an error.</p>
      <div className="money-pools">
        {POOL_ORDER.map((p) => (
          <PoolCard key={p} pool={m.today.pools.find((x) => x.pool === p)!} boosts={m.boosts.filter((b) => b.pool === p)} busy={busy}
            onSave={(n) => act(() => setBudget(p, n))} onExtra={(usdAmount, days, note) => act(() => addBoost(p, usdAmount, days, note))} />
        ))}
      </div>

      {m.boosts.length > 0 && (
        <>
          <h2>Extra money</h2>
          <div className="admin-card"><table className="admin-table">
            <thead><tr><th>Budget</th><th>Extra a day</th><th>Days</th><th>Note</th><th /></tr></thead>
            <tbody>
              {m.boosts.map((b) => (
                <tr key={b.id}>
                  <td>{POOL_TEXT[b.pool].name}</td><td>{usd(b.extraUsd)}</td>
                  <td>{b.startsOn === b.endsOn ? dayName(b.startsOn) : `${dayName(b.startsOn)} to ${dayName(b.endsOn)}`}</td>
                  <td>{b.note ?? ''}</td>
                  <td><button type="button" className="btn btn-outline" disabled={busy} onClick={() => act(() => cancelBoost(b.id))}>Cancel</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </>
      )}

      <div className="admin-panel">
        <h2>Last 30 days, by who it was for</h2>
        <ColumnChart label="AI money per day by who it was for" format={usd} empty="No AI use in the last 30 days."
          series={AUDIENCES.map((k) => AUDIENCE_NAMES[k])} classes={AUDIENCES.map((k) => `money-${k}`)}
          columns={m.daily.map((d) => ({ key: d.day, label: d.day.slice(5), values: AUDIENCES.map((k) => d.byAudience[k] ?? 0) }))} />
      </div>

      <div className="admin-panel">
        <h2>{usd(mo.spentUsd)} this month, {overLimit ? 'and the budgets could pass' : 'well within'} the {usd(mo.limitUsd)} Anthropic limit</h2>
        <p className="admin-dim">
          Day {mo.day} of {mo.daysInMonth}. At this pace the month ends near {usd(mo.forecastUsd)}. If every non-paying budget, with the extra money set for those days, were used up every day
          left, it would reach {usd(mo.worstCaseUsd)}{overLimit ? ': raise the Anthropic limit or lower a budget' : ''}.
        </p>
        <PartsBar label="This month's AI money by who it was for, against the Anthropic limit" parts={parts(mo.byAudience)} format={usd}
          markers={[
            { key: 'worst', value: mo.worstCaseUsd, label: `${usd(mo.worstCaseUsd)} at most`, tone: 'marker' },
            { key: 'limit', value: mo.limitUsd, label: `${usd(mo.limitUsd)} limit`, tone: 'limit' },
          ]} />
      </div>
    </div>
  );
}

function PoolCard(props: {
  pool: PoolToday; boosts: MoneyReport['boosts']; busy: boolean;
  onSave(dailyUsd: number): void; onExtra(usd: number, days: number, note: string): void;
}) {
  const { pool: p } = props;
  const text = POOL_TEXT[p.pool];
  const [daily, setDaily] = useState(String(p.dailyUsd));
  const [extra, setExtra] = useState('10');
  const [days, setDays] = useState('3');
  const [note, setNote] = useState('');
  useEffect(() => { setDaily(String(p.dailyUsd)); }, [p.dailyUsd]);
  const save = (e: FormEvent) => { e.preventDefault(); props.onSave(Number(daily)); };
  const addMore = (e: FormEvent) => { e.preventDefault(); props.onExtra(Number(extra), Number(days), note); setNote(''); };
  const left = Math.max(0, p.budgetUsd - p.spentUsd);
  const ends = props.boosts.map((b) => b.endsOn).sort().at(-1);
  return (
    <article className="money-pool" aria-label={text.name}>
      <div className="money-pool-head"><span className={`money-dot ${p.pool}`} aria-hidden="true" /><h3>{text.name}</h3></div>
      <p className="admin-note">{text.what}</p>
      <div className="money-figure">
        <strong>{usd(p.spentUsd)}</strong>
        <span>of {usd(p.budgetUsd)} today, {usd(left)} left{p.boostUsd > 0 ? ` (${usd(p.dailyUsd)} a day + ${usd(p.boostUsd)} extra${ends && p.pool !== 'global' ? ` until ${dayName(ends)}` : ''})` : ''}</span>
      </div>
      <BudgetGauge label={text.name} spent={p.spentUsd} daily={p.dailyUsd} extra={p.boostUsd} format={usd}
        colour={`money-${p.pool}`} soft={`money-${p.pool}-soft`} />
      <form className="money-row" onSubmit={save}>
        <label htmlFor={`daily-${p.pool}`}>Every day $</label>
        <input id={`daily-${p.pool}`} inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} aria-label={`${text.name}: amount every day, in dollars`} />
        <button type="submit" className="btn btn-outline" disabled={props.busy || Number(daily) === p.dailyUsd}>Save</button>
      </form>
      <div className="money-row">
        <label>Extra today</label>
        {QUICK.map((q) => (
          <button key={q} type="button" className="btn btn-outline" disabled={props.busy} onClick={() => props.onExtra(q, 1, '')}
            aria-label={`Add $${q} to ${text.name} for today`}>+${q}</button>
        ))}
      </div>
      <details>
        <summary>Extra for more days</summary>
        <form className="money-row" onSubmit={addMore}>
          <label htmlFor={`extra-${p.pool}`}>$</label>
          <input id={`extra-${p.pool}`} inputMode="decimal" value={extra} onChange={(e) => setExtra(e.target.value)} aria-label="Extra dollars a day" />
          <label htmlFor={`days-${p.pool}`}>a day for</label>
          <input id={`days-${p.pool}`} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} aria-label="How many days" />
          <label>days</label>
          <input className="money-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why (TikTok promo)" aria-label="Note" />
          <button type="submit" className="btn btn-primary" disabled={props.busy}>Add extra</button>
        </form>
      </details>
    </article>
  );
}
