// Automations (/admin/automations; was Machines): the jobs Shawarma runs on its own, one row each: its status, what it
// did this week, its cost this month and its switch. A switch opens Admin, Settings on its tab,
// where it is changed (server/src/appSettings/). The numbers are the server's
// (server/src/machines/room.ts); this file only words them.
import { getMachines, usd, type MachineRow } from './adminApi';
import { capLine, lastRun, weekWords } from './Machines';
import { ErrorLine, How, PageHead, Panel, Pill, Stat, Stats, Th, useLoad, type LinkTo, type OnError, type Tone } from './ui';

const key = (m: Pick<MachineRow, 'id' | 'sub'>) => (m.sub ? `${m.id}-${m.sub}` : m.id);

/** Each automation's name and one line on what it does. */
export const AUTOMATION_WORDS: Record<string, { name: string; what: string }> = {
  M1: { name: 'Come-back emails', what: 'Day 1, 3 and 7, to people who said yes' },
  'M1-weekly': { name: 'Weekly email', what: 'Mondays, with the week’s idea' },
  'M1-test_end': { name: 'Offer last-day email', what: 'One email on a free Pro offer’s last day' },
  'M1-push': { name: 'Push messages', what: 'At most 2 a week per person' },
  M2: { name: 'Daily track', what: 'A new track for /daily each day' },
  M3: { name: 'Share and remix', what: 'Shared tracks and friends’ versions' },
  M4: { name: 'Library pages', what: 'Tracks for library pages' },
  M5: { name: 'Loop pack', what: '8 loops each month' },
  M6: { name: 'Listening cards', what: 'Posted by hand' },
  M7: { name: 'Telegram bot', what: 'Needs its own bot account' },
};

/** Where each automation's switch is in Settings (the others have none: always on, or not built). */
export const SETTINGS_TAB: Record<string, 'features' | 'messages'> = { M1: 'messages', 'M1-weekly': 'messages', 'M1-push': 'messages', M2: 'features', M4: 'features', M5: 'features' };

/** The status pill: running, always on, off, held, stopped by its rule, not built. */
export function statusOf(m: Pick<MachineRow, 'state' | 'stopped'>): { label: string; tone: Tone } {
  if (m.stopped) return { label: 'Stopped', tone: 'err' };
  return ({
    on: { label: 'Running', tone: 'ok' }, always: { label: 'Always on', tone: 'ok' }, off: { label: 'Off', tone: 'muted' },
    held: { label: 'Held', tone: 'warn' }, not_built: { label: 'Not built', tone: 'muted' },
  } as const)[m.state];
}

export function Automations(props: { onError: OnError; Link: LinkTo }) {
  const [r, error] = useLoad(getMachines, props.onError);
  const { Link } = props;
  return (
    <section className="admin-section">
      <PageHead title="Automations" sub="Jobs Shawarma runs on its own. Each has a switch and a monthly cost.">
        {r && <span className="adm-quiet" data-testid="machines-cost">This month: {usd(r.spentUsd)} of {usd(r.capUsd)}</span>}
      </PageHead>
      <ErrorLine error={error} />
      {r && <>
        <Stats>
          <Stat label="On" value={`${r.on} of ${r.of}`} testId="machines-on" />
          <Stat label="Cost this month" value={usd(r.spentUsd)} note={`of the ${usd(r.capUsd)} cap`} />
          <Stat label="Stopped" value={r.stoppedCount} note="by their stop rule" />
        </Stats>
        <Panel meta={`week of ${weekWords(r.weekFrom, r.weekTo)}`} title="Automations">
          <div className="adm-scroll"><table className="admin-table adm-wrap adm-stack">
            <thead><tr><th>Automation</th><th>Status</th><Th tip="What it did in the last 7 days">This week</Th><Th num>Cost this month</Th><Th tip="Tap a switch to change it in Settings">On</Th></tr></thead>
            <tbody>
              {r.rows.map((m) => {
                const w = AUTOMATION_WORDS[key(m)] ?? { name: m.name, what: '' };
                const s = statusOf(m);
                const on = m.state === 'on' || m.state === 'always';
                return (
                  <tr key={key(m)} data-testid={`machine-${key(m)}`} className={m.state === 'not_built' ? 'adm-off' : undefined}>
                    <td className="cell-name"><strong>{w.name}</strong><div className="adm-dim">{w.what}</div></td>
                    <td className="cell-status"><Pill tone={s.tone} title={m.why}>{s.label}</Pill></td>
                    <td className="cell-week">{m.state === 'not_built' ? '–' : m.week}{m.lastRun && <div className="adm-dim">Last ran {lastRun(m.lastRun)}</div>}</td>
                    <td className="cell-cost num" data-label="Cost this month">{m.monthUsd === null ? '–' : usd(m.monthUsd)}</td>
                    <td className="cell-on">
                      {m.state === 'not_built' ? null : SETTINGS_TAB[key(m)]
                        ? <Link to={`/admin/settings?tab=${SETTINGS_TAB[key(m)]}`} className="adm-switch-link" aria-label={`${w.name}: ${on ? 'on' : 'off'}. Change it in Settings`} title={`${m.why} Change it in Settings.`}>
                          <span className={`adm-switch${on ? ' on' : ''}`}><span /></span>
                        </Link>
                        : <span className={`adm-switch${on ? ' on' : ''}`} role="img" aria-label={on ? 'On' : 'Off'} title={m.state === 'always' ? 'Always on: no switch' : m.why}><span /></span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        </Panel>
      </>}
      <How>
        {r && <p data-testid="machines-cap">{capLine(r)}</p>}
        <p>The switches live in <Link to="/admin/settings">Settings</Link>: tap one to change it there. Off keeps everything an automation already made. The email service’s cost is not counted here.</p>
        {r && <ul>{r.rows.filter((m) => m.state !== 'not_built').map((m) => <li key={key(m)}><strong>{(AUTOMATION_WORDS[key(m)] ?? { name: m.name }).name}:</strong> {m.stop}</li>)}</ul>}
      </How>
    </section>
  );
}
