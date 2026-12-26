// The dashboard's pages as they render (server-rendered markup, no browser): the sidebar with its groups, Activity's list, Unmet requests in words (never a sound's id), Automations' rows, the audit log's details, the comps table.
import type { AnchorHTMLAttributes } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { ActivityItem, MachineRow } from './adminApi';
import { ActivityTable, trackNumbers, viewFromSearch } from './Activity';
import { Sidebar } from './AdminPage';
import { auditDetail } from './AuditLog';
import { AUTOMATION_WORDS, statusOf } from './Automations';
import { CompsTable } from './FreePro';
import { Latest } from './Overview';
import { UnmetView } from './Unmet';
import { soundName, soundNames } from './words';

const Link = ({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={to} {...rest} />;
const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/&#x27;/g, '\'').replace(/\|+/g, '|');

test('the sidebar: Overview and Activity on top, six labelled groups, the page marked', () => {
  const html = renderToStaticMarkup(<Sidebar page="retention" />);
  const t = text(html);
  expect(t).toContain('|Overview|Activity|Users|Users|Free Pro|Subscriptions|Subscriptions|Revenue|Payments|Growth|Retention|Funnel|Emails and push|');
  expect(t).toContain('|Content|Shared tracks|Reports|AI spending|Issues|Unmet requests|System|Automations|Audit log|Settings|');
  expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  expect(html).toMatch(/href="\/admin\/retention" class="adm-nav-item on" aria-current="page"/);
  // nothing waits for the owner: no page and no badge for it
  expect(html).not.toMatch(/adm-badge|To do|Approvals|waiting/);
  expect(t).not.toMatch(/week 2|tests?\b|machines?|inbox/i);
});

const item = (o: Partial<ActivityItem>): ActivityItem => ({ id: 'track-1', at: '2026-11-09T10:00:00.000Z', type: 'library', title: 'Quiet pages', where: null, result: 'published', reason: null, ...o });
const table = (items: ActivityItem[]) => renderToStaticMarkup(
  <ActivityTable items={items} playing={null} busy={false} numbers={new Map([['daily-a', '12 plays, 3 made own']])} onPlay={() => {}} onUndo={() => {}} />);

test('Activity: one list with the result and the reason; undo where it can be undone; nothing to approve, reject or send', () => {
  const items = [
    item({}),
    item({ id: 'daily-a', type: 'daily', title: 'Desert drive', where: '2026-11-09', result: 'published', url: '/daily/2026-11-09', play: { code: 's("bd")', precheck: '/x' }, undo: { label: 'Take down', path: '/x', reason: true } }),
    item({ id: 'track-b', type: 'library', title: 'Rain', result: 'dropped', reason: 'It is too quiet' }),
    item({ id: 'pack-2026-11', type: 'pack', title: 'Pack', result: 'off', reason: 'a click', undo: { label: 'Put back', path: '/x', reason: false } }),
  ];
  const t = text(table(items));
  expect(t).toContain('|Library|Quiet pages|Published|');
  expect(t).toContain('|Daily track|Desert drive|2026-11-09 · 12 plays, 3 made own|Published|');
  expect(t).toMatch(/\|Library\|Rain\|It is too quiet\|Dropped\|/);
  expect(t).toMatch(/Taken off\|[^|]+\|Put back\|/);
  expect(table(items)).toContain('aria-label="Play Desert drive"');
  expect(t).not.toMatch(/Approve|Reject|Send|Waiting/);
  expect(text(table([]))).toContain('Nothing yet.');
  expect(viewFromSearch('?type=daily')).toBe('daily');
  expect(viewFromSearch('?tab=loops')).toBe('all');
  expect(trackNumbers(null, null).size).toBe(0);
});

test('Overview shows the latest activity, with nothing to answer', () => {
  const html = renderToStaticMarkup(<Latest items={[item({})]} />);
  expect(text(html)).toContain('|Published|Quiet pages|Library|');
  expect(html).not.toContain('<button');
});

test('a sound\'s id in words: never "gm_…", a drum by its name, words a person typed as they are', () => {
  expect(soundName('gm_choir_aahs')).toBe('a choir sound');
  expect(soundName('gm_voice_oohs')).toBe('a voice sound');
  expect(soundName('gm_acoustic_grand_piano')).toBe('acoustic grand piano');
  expect(soundName('bd')).toBe('a kick drum');
  expect(soundName('RolandTR808_hh')).toBe('a hi-hat');
  expect(soundName('oud')).toBe('oud');
  expect(soundName('sawtooth')).toBe('a saw synth');
  expect(soundName('piano_2')).toBe('piano');
  expect(soundNames(['gm_choir_aahs', 'bd'])).toBe('a choir sound, a kick drum');
});

test('Unmet requests: count cards first, then voice asks in plain words, sounds named, never an id', () => {
  const asks = [
    { at: '2026-11-01T10:00:00.000Z', userId: 'u-1', week: 'baseline', kind: 'sung_words' as const, outcome: 'change' as const, usedInstead: 'gm_choir_aahs' },
    { at: '2026-10-26T10:00:00.000Z', userId: 'u-2', week: 'baseline', kind: 'humming' as const, outcome: 'cut' as const, usedInstead: '' },
    { at: '2026-10-21T10:00:00.000Z', userId: 'u-2', week: 'baseline', kind: 'humming' as const, outcome: 'change' as const, usedInstead: '' },
  ];
  const gaps = [{ sound: 'oud', kind: 'sound' as const, asks: 3, people: 2, usedInstead: ['gm_acoustic_guitar_nylon', 'gm_sitar'] }];
  const voice = text(renderToStaticMarkup(<UnmetView asks={asks} gaps={gaps} Link={Link} />));
  expect(voice).toContain('|Asked for a voice|3|sung words 1 · humming 2|');
  expect(voice).toContain('|Asked for a sound we lack|3|1 different sound|');
  expect(voice).toContain('|People asking for a voice|2|');
  expect(voice).toContain('|1 Nov|Sung words|Used a choir sound instead|Open person|');
  expect(voice).toContain('|26 Oct|Humming|The reply failed|Open person|');
  expect(voice).toContain('|21 Oct|Humming|Made the change without a voice|');
  const sounds = renderToStaticMarkup(<UnmetView asks={asks} gaps={gaps} Link={Link} view="sounds" />);
  expect(text(sounds)).toContain('|Oud|2|3|Acoustic guitar nylon, sitar|');
  for (const html of [voice, sounds]) expect(html).not.toMatch(/gm_|_aahs/);
});

const machine = (o: Partial<MachineRow>): MachineRow => ({
  id: 'M2', name: 'Daily track', state: 'on', why: 'On', change: 'Set SHAWARMA_DAILY_TRACK', week: '14 made', monthUsd: 0.22, capUsd: null, capWords: null,
  stop: 'rule', stopped: false, lastRun: null, ...o,
});

test('Automations: a name and a line for each job, never its number; the status pill by state and stop rule', () => {
  for (const k of ['M1', 'M1-weekly', 'M1-test_end', 'M1-push', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7']) expect(AUTOMATION_WORDS[k]?.name, k).toBeTruthy();
  expect(Object.values(AUTOMATION_WORDS).map((w) => `${w.name} ${w.what}`).join(' ')).not.toMatch(/\bM\d|machine|test\b/i);
  expect(statusOf(machine({}))).toEqual({ label: 'Running', tone: 'ok' });
  expect(statusOf(machine({ state: 'held' }))).toEqual({ label: 'Held', tone: 'warn' });
  expect(statusOf(machine({ state: 'off' })).label).toBe('Off');
  expect(statusOf(machine({ state: 'not_built' })).label).toBe('Not built');
  expect(statusOf(machine({ stopped: true }))).toEqual({ label: 'Stopped', tone: 'err' });
});

test('the audit log\'s details: a comp\'s end, a reason, a budget; never an id', () => {
  expect(auditDetail({ action: 'comp_pro', detail: { until: '2026-12-31T23:59:59.999Z' } })).toBe('until 2026-12-31');
  expect(auditDetail({ action: 'suspend', detail: { reason: 'spam', sessionsEnded: 2 } })).toBe('“spam”');
  expect(auditDetail({ action: 'set_budget', detail: { pool: 'visitor', dailyUsd: 2.5 } })).toBe('visitor, $2.50 a day');
  expect(auditDetail({ action: 'share_take_down', detail: { share: 'abc123' } })).toBe('');
});

test('the comps table: one row per comp with its end and an End button; empty says so', () => {
  const html = renderToStaticMarkup(<CompsTable comps={[{ userId: 'u-1', email: 'friend@example.com', until: '2026-12-31T23:59:59.999Z', by: 'boss@example.com', since: '2026-11-01T10:00:00.000Z' }]} busy={false} Link={Link} onEnd={() => {}} />);
  expect(text(html)).toContain('|friend@example.com|31 Dec|boss@example.com|1 Nov|End|');
  expect(html).toContain('href="/admin/users/u-1"');
  expect(text(renderToStaticMarkup(<CompsTable comps={[]} busy={false} Link={Link} onEnd={() => {}} />))).toContain('Nobody has a comp.');
});
