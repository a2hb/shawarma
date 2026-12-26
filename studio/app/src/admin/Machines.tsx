// The machines' words (Automations.tsx, Activity.tsx): the month's spend against the cap, the week, when a job last
// ran, a machine's state in one sentence, the daily track's stop rule.
import { usd, type DailyReport, type MachineRow, type MachinesReport } from './adminApi';

export const STATE_WORDS: Record<MachineRow['state'], string> = { on: 'On', off: 'Off', held: 'Held off', always: 'Always on', not_built: 'Not built' };

/** "4 to 10 November" (UTC) for the week the rows count. */
export function weekWords(from: string, to: string): string {
  const d = (s: string, month: boolean) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', ...(month ? { month: 'long' } : {}), timeZone: 'UTC' });
  const sameMonth = new Date(from).getUTCMonth() === new Date(to).getUTCMonth();
  return `${d(from, !sameMonth)} to ${d(to, true)}`;
}

/** The top line: the month's spend against the cap, and what happens at the cap. */
export function capLine(r: Pick<MachinesReport, 'spentUsd' | 'capUsd' | 'month'>): string {
  const month = new Date(`${r.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  return `${usd(r.spentUsd)} used of the ${usd(r.capUsd)} cap for ${month}. At ${usd(r.capUsd)} the daily track, the library and the loop pack stop making new things until the next month. Mail that is already planned still goes out.`;
}

/** "3 Nov, 06:00" (UTC), or "never". */
export const lastRun = (iso: string | null) => (iso ? `${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}, ${new Date(iso).toISOString().slice(11, 16)} UTC` : 'never');

const MACHINES = { daily: ['The daily track', 'Daily track'], library: ['The library machine', 'Library pages'], loop: ['The loop pack machine', 'Loop pack'] } as const;
/** A machine's state as one sentence. */
export function machineLine(kind: keyof typeof MACHINES, m: { on: boolean; perDay: number; capUsd: number; spend: { todayUsd: number; monthUsd: number }; held?: 'no_render' | null }): string {
  const [name, sw] = MACHINES[kind];
  if (!m.on) return `${name} is off (${sw} in Settings): it makes nothing and spends nothing. What is here stays.`;
  if (m.held) return `${name} is held off: this server has no render worker, and a loop must be rendered to check its seam.`;
  return `${name} is on: up to ${m.perDay} a day, at most ${usd(m.capUsd)} a day (today ${usd(m.spend.todayUsd)}, this month ${usd(m.spend.monthUsd)}).`;
}

/** The stop rule as one sentence with its numbers. */
export function stopLine(r: DailyReport['stopRule']): string {
  const per = Math.round(1 / r.share);
  const now = r.posted < r.after
    ? `Now: ${r.posted} of ${r.after} posted, ${r.plays} ${r.plays === 1 ? 'play' : 'plays'}, ${r.makeOwn} “Make your own”.`
    : `Now: ${r.posted} posted, ${r.makeOwn} “Make your own” from ${r.plays} ${r.plays === 1 ? 'play' : 'plays'}${r.weekly ? ': the machine is on one track a week.' : ': it holds.'}`;
  return `Stop rule: after ${r.after} posted tracks, if fewer than 1 in ${per} plays leads to “Make your own from this”, the machine goes to one track a week. ${now}`;
}
