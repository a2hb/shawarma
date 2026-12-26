// Funnel (/admin/funnel): of the people who signed up in a window, how far they got: stat cards, the steps as bars,
// sign-ups, trials and payments per day, and the table by where they came from.
import { useContext, useState } from 'react';
import { getFunnel, pct } from './adminApi';
import { BarList, LineChart } from './charts';
import { Go } from './nav';
import { EmptyRow, ErrorLine, How, PageHead, Panel, Stat, Stats, Tabs, Th, useLoad, type OnError } from './ui';

const WINDOWS = [7, 30, 90, 365];
/** The funnel's bars, in words. */
const BAR_NAMES: Record<string, string> = {
  signup: 'Signed up', first_project: 'Made a project', first_chat_refused_free: 'Asked in the chat', trial_started: 'Started a trial', trial_converted: 'Paid',
};

export function Funnel(props: { search: string; onError: OnError }) {
  const go = useContext(Go);
  const asked = Number(new URLSearchParams(props.search).get('days'));
  const days = WINDOWS.includes(asked) ? asked : 30;
  const [f, error] = useLoad(() => getFunnel(days), props.onError, [days]);
  const [view, setView] = useState<'steps' | 'daily' | 'source'>('steps');
  const step = (k: string) => f?.steps?.find((s) => s.step === k)?.people ?? 0;
  const signups = step('signup');
  const paid = f?.steps?.at(-1)?.people ?? 0;
  return (
    <section className="admin-section">
      <PageHead title="Funnel" sub="Of the people who signed up, how far they got.">
        <label className="adm-select">
          <span className="visually-hidden">Window</span>
          <select value={days} onChange={(e) => go(`/admin/funnel?days=${e.target.value}`)} aria-label="Window">
            {WINDOWS.map((d) => <option key={d} value={d}>Last {d} days</option>)}
          </select>
        </label>
      </PageHead>
      <ErrorLine error={error} />
      {f && <>
        <Stats>
          <Stat label="Sign-ups" value={signups} note={`last ${days} days`} />
          <Stat label="Made a project" value={step('first_project')} note={signups ? pct(step('first_project') / signups) : '–'} />
          <Stat label="Trials" value={step('trial_started')} note={signups ? pct(step('trial_started') / signups) : '–'} />
          <Stat label="Paid" value={paid} note={signups ? `${pct(paid / signups)} of sign-ups` : '–'} />
        </Stats>
        <Tabs label="Funnel views" value={view} onChange={setView} tabs={[{ key: 'steps', label: 'Steps' }, { key: 'daily', label: 'Per day' }, { key: 'source', label: 'By source' }]} />
        {view === 'steps' && (
          <Panel title="Steps" meta="share of the step above">
            <BarList label={`Funnel, people who signed up in the last ${days} days`} format={String} empty="Nobody signed up in this window." max={signups}
              bars={(f.steps ?? []).map((s, i, all) => ({
                key: s.step, label: BAR_NAMES[s.step] ?? s.step, value: s.people, tone: 1,
                ...(i > 0 ? { note: all[i - 1].people ? pct(s.people / all[i - 1].people) : '–' } : {}),
              }))} />
          </Panel>
        )}
        {view === 'daily' && (
          <Panel title="Per day" meta={`last ${days} days`}>
            <LineChart label={`Sign-ups, trials and payments per day, last ${days} days`} format={String} empty="Nothing happened in this window."
              days={(f.daily ?? []).map((d) => d.day.slice(5))}
              lines={[
                { name: 'Signed up', values: (f.daily ?? []).map((d) => d.signup), tone: 2 },
                { name: 'Started a trial', values: (f.daily ?? []).map((d) => d.trial_started), tone: 1 },
                { name: 'Paid', values: (f.daily ?? []).map((d) => d.trial_converted), tone: 0 },
              ]} />
          </Panel>
        )}
        {view === 'source' && (
          <Panel>
            <div className="adm-scroll"><table className="admin-table">
              <thead><tr><th>Source</th><Th num>Sign-ups</Th><Th num>Trials</Th><Th num>Paid</Th><Th num tip="Paid, of sign-ups">Rate</Th></tr></thead>
              <tbody>
                {(f.bySource ?? []).map((r) => (
                  <tr key={r.source}><td>{r.source === 'direct' ? 'Direct' : r.source}</td><td className="num">{r.signups}</td><td className="num">{r.trials}</td><td className="num">{r.paid}</td><td className="num">{pct(r.rate)}</td></tr>
                ))}
                {(f.bySource ?? []).length === 0 && <EmptyRow cols={5}>Nobody signed up in this window.</EmptyRow>}
              </tbody>
            </table></div>
          </Panel>
        )}
      </>}
      <How label="How this is counted">
        <p>Each person counts once per step, from the day they signed up in the window; a later step is counted however long it took. Our own accounts (the admins and “Our own accounts” in Settings) are left out.</p>
        {f && <ul>{f.rates.map((r) => <li key={r.label}>{r.label[0].toUpperCase() + r.label.slice(1)}: {pct(r.rate)}</li>)}</ul>}
      </How>
    </section>
  );
}
