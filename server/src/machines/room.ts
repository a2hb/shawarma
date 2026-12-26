// Each row says whether it is on and why (its environment switch, or what holds it off), what it did this week, what
// it cost this month against its cap, its stop rule with its numbers, and when it last ran. The switches are read
// here, never changed: they are environment values.
//
// GET /api/admin/machines (behind the admin check).
import { LIBRARY_PAGES, LOOP_SLOTS, packMonthOf } from '@shawarma/shared';
import type { Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import type { DailyConfig } from '../daily/machine';
import { DAILY_VISITOR_ID, STOP_AFTER, STOP_SHARE, stopRule } from '../daily/machine';
import type { Queryable } from '../db';
import { comebackStats, KILL_COMPLAINT_SHARE, KILL_MIN_SENT, KILL_UNSUBSCRIBE_SHARE, type ComebackConfig } from '../email/comeback';
import { LIBRARY_VISITOR_ID, LOOP_VISITOR_ID, type MachineConfig } from '../library/machine';
import { machinesMonth, machinesMonthCap, monthStartOf } from './budget';

const WEEK_MS = 7 * 864e5;
export const LIBRARY_STOP = { pages: 20, visits: 50, day: 120, emptyDays: 90 };
export const LOOP_STOP = { packs: 3, downloads: 20 };
export const SHARE_STOP = { kept: 30, share: 0.05 };

export type MachineId = 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7';
export interface MachineRow {
  id: MachineId;
  sub?: 'weekly' | 'test_end' | 'push';
  name: string;
  state: 'on' | 'off' | 'held' | 'always' | 'not_built';
  /** Why it is in that state: the switch, or what holds it off. */
  why: string;
  /** How to change it (an environment value). */
  change: string | null;
  week: string;
  monthUsd: number | null;
  capUsd: number | null;
  capWords: string | null;
  stop: string;
  stopped: boolean;
  lastRun: string | null;
}

export interface MachinesReport {
  month: string;
  weekFrom: string;
  weekTo: string;
  capUsd: number;
  spentUsd: number;
  heldUsd: number;
  on: number;
  of: number;
  stoppedCount: number;
  rows: MachineRow[];
}

export interface RoomDeps {
  comeback: { config: ComebackConfig; blocked: boolean; mailOn: boolean; weeklyOn: boolean };
  /**
   * Push messages: on (keys set, worker not off, the Settings switch on), whether SHAWARMA_PUSH_WORKER=off, and
   * whether the switch is off.
   */
  push: { on: boolean; workerOff: boolean; switchOff?: boolean };
  daily: DailyConfig;
  library: MachineConfig;
  loops: MachineConfig & { held: 'no_render' | null };
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export async function machinesReport(db: Queryable, d: RoomDeps, now: Date): Promise<MachinesReport> {
  const weekStart = new Date(now.getTime() - WEEK_MS);
  const monthStart = monthStartOf(now);
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const q = async <T extends object>(sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;

  // the cost ledger, this month, by machine
  const spend = new Map((await q<{ visitor_id: string | null; usd: number }>(
    `select visitor_id, coalesce(sum(cost_usd), 0)::float8 as usd from usage_events where audience = 'machine' and created_at >= $1 and created_at <= $2 group by visitor_id`,
    [monthStart, now])).map((r) => [r.visitor_id ?? '', r.usd]));
  const cost = (id: string) => spend.get(id) ?? 0;
  const known = new Set([DAILY_VISITOR_ID, LIBRARY_VISITOR_ID, LOOP_VISITOR_ID]);
  const comebackUsd = [...spend.entries()].filter(([k]) => !known.has(k)).reduce((a, [, v]) => a + v, 0);

  const mail = (await q<{ kind: string; sent: number; people: number; unsub: number; last: Date | null }>(
    `select case when kind like 'weekly:%' then 'weekly' when kind = 'test_end' then 'test_end' else 'comeback' end as kind,
            count(*) filter (where status = 'sent' and sent_at >= $1)::int as sent,
            count(distinct user_id) filter (where status = 'sent' and sent_at >= $1)::int as people,
            count(*) filter (where unsubscribed_at >= $1)::int as unsub,
            max(created_at) as last
     from comeback_mail group by 1`, [weekStart]));
  const m = (k: string) => mail.find((x) => x.kind === k) ?? { sent: 0, people: 0, unsub: 0, last: null };
  const stats = await comebackStats(db, d.comeback.config.resumeAfter);
  const paused = stats.filter((s) => s.paused);
  const cameBack = stats.reduce((a, s) => a + s.workedAfter, 0);
  const cb = d.comeback;
  const cbState: MachineRow['state'] = !cb.config.on ? 'off' : cb.blocked || !cb.mailOn ? 'held' : 'on';
  const cbWhy = !cb.config.on ? 'Off: Come-back mail is off in Settings.'
    : cb.blocked ? 'Held off: RESEND_WEBHOOK_SECRET is not set, so bounces and spam complaints would never be known.'
      : !cb.mailOn ? 'Held off: email is off (RESEND_API_KEY is not set).' : 'On (Come-back mail in Settings).';
  const c1 = m('comeback');
  const rows: MachineRow[] = [{
    id: 'M1', name: 'Come-back mail', state: cbState, why: cbWhy, change: 'Turn on Come-back mail in Admin, Settings (the server needs RESEND_WEBHOOK_SECRET in its environment).',
    week: `${plural(c1.sent, 'mail', 'mails')} to ${plural(c1.people, 'new sign-up', 'new sign-ups')}. ${plural(cameBack, 'person', 'people')} worked on a track after a mail (all time). ${plural(c1.unsub, 'unsubscribe', 'unsubscribes')}.`,
    monthUsd: comebackUsd, capUsd: cb.config.versionDailyCapUsd * daysInMonth, capWords: `${usd(cb.config.versionDailyCapUsd)} a day for the day-3 versions`,
    stop: `A kind pauses at over ${KILL_UNSUBSCRIBE_SHARE * 100}% unsubscribes (from ${KILL_MIN_SENT} mails) or ${KILL_COMPLAINT_SHARE * 100}% spam complaints.${paused.length ? ` Paused now: ${paused.map((s) => `${s.kind} (${s.paused})`).join(', ')}.` : ' None paused.'}`,
    stopped: paused.length > 0, lastRun: iso(c1.last),
  }];
  const w = m('weekly');
  const weeklyOn = cbState === 'on' && cb.weeklyOn;
  rows.push({
    id: 'M1', sub: 'weekly', name: 'Weekly mail', state: weeklyOn ? 'on' : cbState === 'held' && cb.weeklyOn ? 'held' : 'off',
    why: weeklyOn ? 'On (Weekly mail in Settings, with the come-back mail).' : cb.weeklyOn ? 'Held off with the come-back mail.' : 'Off: Weekly mail is off in Settings (it needs Come-back mail too).',
    change: 'Turn on Weekly mail in Admin, Settings.',
    week: `${plural(w.sent, 'weekly mail', 'weekly mails')} sent.`, monthUsd: 0, capUsd: null, capWords: 'no AI money: plain mail',
    stop: 'Goes with the come-back mail\'s stop rule; one mail a week, none after 4 unanswered.', stopped: false, lastRun: iso(w.last),
  });
  const te = m('test_end');
  rows.push({
    id: 'M1', sub: 'test_end', name: 'A named test\'s last-day mail', state: cb.mailOn ? 'always' : 'held',
    why: cb.mailOn ? 'On whenever email is on: a service notice to the people in a named test, not a marketing mail.' : 'Held off: email is off (RESEND_API_KEY is not set).',
    change: null, week: `${plural(te.sent, 'mail', 'mails')} sent.`, monthUsd: 0, capUsd: null, capWords: 'no AI money: plain mail',
    stop: 'One mail per person per test, on its last day.', stopped: false, lastRun: iso(te.last),
  });
  const ps = (await q<{ sent: number; people: number; opened: number; last: Date | null }>(
    `select count(*) filter (where created_at >= $1)::int as sent, count(distinct user_id) filter (where created_at >= $1)::int as people,
            count(opened_at) filter (where created_at >= $1)::int as opened, max(created_at) as last
     from push_events where event = 'sent'`, [weekStart]))[0];
  rows.push({
    id: 'M1', sub: 'push', name: 'Push messages about your track', state: d.push.on ? 'on' : 'off',
    why: d.push.on ? 'On (SHAWARMA_PUSH_PUBLIC_KEY and SHAWARMA_PUSH_PRIVATE_KEY are set): only to people who said yes.'
      : d.push.workerOff ? 'Off: SHAWARMA_PUSH_WORKER=off (the kill switch: the worker unregisters itself).'
        : d.push.switchOff ? 'Off: Push messages is off in Settings.'
        : 'Off: SHAWARMA_PUSH_PUBLIC_KEY and SHAWARMA_PUSH_PRIVATE_KEY are not set (make them with `shawarma push-keys`).',
    change: d.push.on ? 'To stop: turn off Push messages in Admin, Settings.' : d.push.switchOff ? 'Turn on Push messages in Admin, Settings.' : 'Put the push keys (SHAWARMA_PUSH_PUBLIC_KEY, SHAWARMA_PUSH_PRIVATE_KEY) in the server\'s environment, then restart it.',
    week: `${plural(ps.sent, 'message', 'messages')} to ${plural(ps.people, 'person', 'people')}, ${ps.opened} opened.`,
    monthUsd: 0, capUsd: null, capWords: 'no AI money: the browsers\' push services',
    stop: 'Two real events only (a friend\'s version, free changes back); at most 2 a person in any 7 days; quiet hours 08:00 to 22:00.',
    stopped: false, lastRun: iso(ps.last),
  });

  const dWeek = (await q<{ made: number; passed: number; plays: number; own: number }>(
    `select count(*) filter (where created_at >= $1)::int as made, count(*) filter (where state = 'passed' and decided_at >= $1)::int as passed,
            coalesce(sum(plays), 0)::int as plays, coalesce(sum(make_own), 0)::int as own from daily_tracks`, [weekStart]))[0];
  const dLast = (await q<{ at: Date | null }>('select max(updated_at) as at from daily_track_runs'))[0].at;
  const rule = await stopRule(db, now);
  rows.push({
    id: 'M2', name: 'Daily track', state: d.daily.on ? 'on' : 'off', why: d.daily.on ? `On (Daily track in Settings): up to ${d.daily.perDay} a day.` : 'Off: Daily track is off in Settings.',
    change: 'Turn it on in Admin, Settings.',
    week: `${plural(dWeek.made, 'track', 'tracks')} made, ${dWeek.passed} passed the checks. ${plural(dWeek.plays, 'play', 'plays')} and ${dWeek.own} “Make your own from this” in all.`,
    monthUsd: cost(DAILY_VISITOR_ID), capUsd: d.daily.capUsd * daysInMonth, capWords: `${usd(d.daily.capUsd)} a day`,
    stop: `After ${STOP_AFTER} posted tracks, under 1 in ${Math.round(1 / STOP_SHARE)} plays leads to “Make your own from this”: one track a week. Now: ${rule.posted} posted, ${rule.makeOwn} from ${rule.plays} plays.`,
    stopped: rule.weekly, lastRun: iso(dLast),
  });

  const s = (await q<{ shared: number; versions: number; plays: number; all: number }>(
    `select (select count(*)::int from shares where created_at >= $1 and taken_down_at is null) as shared,
            (select count(*)::int from share_versions where made_at >= $1) as versions,
            (select coalesce(sum(plays), 0)::int from shares where taken_down_at is null) as plays,
            (select count(*)::int from shares where taken_down_at is null) as "all"`, [weekStart]))[0];
  rows.push({
    id: 'M3', name: 'Share and remix', state: 'always', why: 'Part of the product: no switch.', change: null,
    week: `${plural(s.shared, 'track', 'tracks')} shared, ${plural(s.versions, 'friend version', 'friend versions')} sent back. ${plural(s.plays, 'play', 'plays')} on shared pages in all.`,
    monthUsd: null, capUsd: null, capWords: 'a friend\'s change counts with the visitors\' budget',
    stop: `After ${SHARE_STOP.kept} kept tracks, under ${SHARE_STOP.share * 100}% shared: move or reword the ask (the page stays). Shared now: ${s.all}.`,
    stopped: false, lastRun: null,
  });

  const lib = (await q<{ made: number; passed: number; plays: number }>(
    `select count(*) filter (where created_at >= $1)::int as made, count(*) filter (where state = 'passed' and decided_at >= $1)::int as passed,
            coalesce(sum(plays) filter (where state = 'passed'), 0)::int as plays
     from machine_tracks where kind = 'library'`, [weekStart]))[0];
  const pages = (await q<{ page_id: string; published_at: Date; tracks: number }>(
    `select p.page_id, p.published_at, (select count(*)::int from machine_tracks t where t.kind = 'library' and t.target = p.page_id and t.state = 'passed') as tracks
     from library_pages p where p.unpublished_at is null`)).filter((p) => p.tracks >= 3);
  const firstPub = pages.map((p) => p.published_at.getTime()).sort()[0];
  const libDay = firstPub ? Math.floor((now.getTime() - firstPub) / 864e5) + 1 : 0;
  const libLast = (await q<{ at: Date | null }>(`select max(updated_at) as at from machine_runs where machine = 'library'`))[0].at;
  rows.push({
    id: 'M4', name: 'Library pages', state: d.library.on ? 'on' : 'off', why: d.library.on ? `On (Library pages in Settings): up to ${d.library.perDay} a day.` : 'Off: Library pages is off in Settings.',
    change: 'Turn it on in Admin, Settings.',
    week: `${plural(lib.made, 'track', 'tracks')} made, ${lib.passed} passed. ${pages.length} of ${LIBRARY_PAGES.length} pages public, ${plural(lib.plays, 'play', 'plays')} on them.`,
    monthUsd: cost(LIBRARY_VISITOR_ID), capUsd: d.library.capUsd * daysInMonth, capWords: `${usd(d.library.capUsd)} a day`,
    stop: `${LIBRARY_STOP.pages} pages under ${LIBRARY_STOP.visits} search visits a month by day ${LIBRARY_STOP.day}: stop. A page with 0 search clicks after ${LIBRARY_STOP.emptyDays} days is merged or removed. Now: day ${libDay} of ${LIBRARY_STOP.day}; search visits are in Umami, not here.`,
    stopped: false, lastRun: iso(libLast),
  });

  const month = packMonthOf(now);
  const lp = (await q<{ made: number; passed: number; month_passed: number }>(
    `select count(*) filter (where created_at >= $1)::int as made, count(*) filter (where state = 'passed' and decided_at >= $1)::int as passed,
            count(*) filter (where state = 'passed' and target = $2)::int as month_passed
     from machine_tracks where kind = 'loop'`, [weekStart, month]))[0];
  const packs = await q<{ month: string; downloads: number; unpublished_at: Date | null }>('select month, downloads, unpublished_at from loop_packs order by month');
  const monthPublished = packs.some((p) => p.month === month && !p.unpublished_at);
  const low = packs.filter((p) => p.downloads < LOOP_STOP.downloads);
  // the stop rule: the first 3 packs each under 20 downloads (counted once the newest of them is a month old)
  const loopStopped = packs.length >= LOOP_STOP.packs && packs.slice(0, LOOP_STOP.packs).every((p) => p.downloads < LOOP_STOP.downloads);
  const loopLast = (await q<{ at: Date | null }>(`select max(updated_at) as at from machine_runs where machine = 'loop'`))[0].at;
  const lo = d.loops;
  rows.push({
    id: 'M5', name: 'Monthly loop pack', state: !lo.on ? 'off' : lo.held ? 'held' : 'on',
    why: !lo.on ? 'Off: Loop pack is off in Settings.' : lo.held ? 'Held off: this server has no render worker (RENDER_SERVICE_URL, RENDER_KEY), and a loop must be rendered to check its seam.' : `On (Loop pack in Settings): up to ${lo.perDay} a day.`,
    change: 'Turn it on in Admin, Settings.',
    week: `${plural(lp.made, 'loop', 'loops')} made, ${lp.passed} passed. This month: ${lp.month_passed} of ${LOOP_SLOTS} passed${monthPublished ? ', published' : ''}. ${plural(packs.reduce((a, p) => a + p.downloads, 0), 'download', 'downloads')} in all.`,
    monthUsd: cost(LOOP_VISITOR_ID), capUsd: lo.capUsd * daysInMonth, capWords: `${usd(lo.capUsd)} a day`,
    stop: `${LOOP_STOP.packs} packs under ${LOOP_STOP.downloads} downloads each: stop. Now: ${packs.length} ${packs.length === 1 ? 'pack' : 'packs'}, ${low.length} under ${LOOP_STOP.downloads}.`,
    stopped: loopStopped, lastRun: iso(loopLast),
  });


  const total = await machinesMonth(db, now);
  const main = rows.filter((r) => !r.sub);
  return {
    month: monthStart.toISOString().slice(0, 7), weekFrom: weekStart.toISOString(), weekTo: now.toISOString(),
    capUsd: machinesMonthCap(), spentUsd: total.spentUsd, heldUsd: total.heldUsd,
    on: main.filter((r) => r.state === 'on' || r.state === 'always').length, of: main.length,
    stoppedCount: rows.filter((r) => r.stopped).length, rows,
  };
}

export function registerMachinesRoom(app: Hono<AppEnv>, deps: RoomDeps & { db: Queryable; now: () => Date }): void {
  app.get('/api/admin/machines', async (c) => c.json(await machinesReport(deps.db, deps, deps.now())));
}
