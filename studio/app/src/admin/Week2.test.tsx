// The words behind Retention, Emails and push and Unmet requests (server-rendered markup, no browser): row names, the
// goal cell in each state, what happened to an ask for a voice, the mail's state and the week's idea field.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { ComebackMailReport, Week2Report, Week2Row, WeekIdeasReport } from './adminApi';
import { EmailsView } from './Emails';
import { RetentionView } from './Retention';
import { askOutcome, cameBackCell, goalCell, ideaPreview, mailState, shortDay, speedWords, weekBadge, weekIdeaLabel, WeekIdeaField, weekLabel } from './Week2';

const row = (o: Partial<Omit<Week2Row, 'week2'>> & { week2?: Partial<Week2Row['week2']> } = {}): Week2Row => ({
  key: '2026-11-17', baseline: false, from: '2026-11-17', to: '2026-11-23', signups: 9, firstRequest: 8, firstSound: 8, firstKept: 5,
  cameBack: { people: 3, open: 0 }, turnEnds: { turns: 30, cut: 1, limit: 2, left: 8 }, voiceAsks: 0, ...o,
  week2: { worked: 2, full: 9, workedSoFar: 2, started: 9, opensAt: '2026-11-24T10:00:00.000Z', closesAt: '2026-12-07T09:00:00.000Z', ...o.week2 },
});
const BASE = row({ key: 'baseline', baseline: true, from: null, to: '2026-11-09', signups: 12, firstRequest: 11, firstSound: null, firstKept: 6,
  cameBack: { people: 2, open: 0 }, week2: { worked: 0, full: 10, workedSoFar: 0, started: 12 }, turnEnds: { turns: 48, cut: 5, limit: null, left: 9 }, voiceAsks: 8 });
const ANCHOR = '2026-11-10T00:00:00.000Z';

test('row names: days in UTC, the month once when it is the same, "Before 10 Nov" for the baseline', () => {
  expect(shortDay('2026-12-03T23:30:00.000Z')).toBe('3 Dec');
  expect(weekLabel(row(), ANCHOR)).toBe('17 to 23 Nov');
  expect(weekLabel(row({ from: '2026-12-01', to: '2026-12-07' }), ANCHOR)).toBe('1 to 7 Dec');
  expect(weekLabel(row({ from: '2026-11-24', to: '2026-11-30' }), ANCHOR)).toBe('24 to 30 Nov');
  expect(weekLabel(row({ from: '2026-12-29', to: '2027-01-04' }), ANCHOR)).toBe('29 Dec to 4 Jan');
  expect(weekLabel(BASE, ANCHOR)).toBe('Before 10 Nov');
});

test('the goal cell: full week, part full, open so far, not started, no sign-ups', () => {
  expect(goalCell(row())).toEqual({ main: '2 of 9', sub: '22%' });
  expect(goalCell(BASE)).toEqual({ main: '0 of 10', sub: '0%, of 10 with a full week 2' });
  expect(goalCell(row({ signups: 11, week2: { worked: 0, full: 0, workedSoFar: 1, started: 11 } }))).toEqual({ main: '1 of 11', sub: 'so far' });
  expect(goalCell(row({ signups: 6, week2: { worked: 0, full: 0, workedSoFar: 0, started: 0, opensAt: '2026-12-08T09:00:00.000Z' } }))).toEqual({ main: null, sub: 'from 8 Dec' });
  expect(goalCell(row({ signups: 0, week2: { worked: 0, full: 0, workedSoFar: 0, started: 0, opensAt: null, closesAt: null } }))).toEqual({ main: null, sub: 'no sign-ups' });
});

test('the badge and the came-back cell', () => {
  expect(weekBadge(BASE)).toBe('true baseline');
  expect(weekBadge(row())).toBeNull();
  expect(weekBadge(row({ week2: { full: 3, closesAt: '2026-12-13T08:00:00.000Z' } }))).toBe('open to 13 Dec');
  expect(weekBadge(row({ week2: { full: 0, started: 0 } }))).toBe('not started');
  expect(weekBadge(row({ signups: 0 }))).toBeNull();
  expect(cameBackCell(row())).toBe('3');
  expect(cameBackCell(row({ cameBack: { people: 1, open: 4 } }))).toBe('1 so far');
  expect(cameBackCell(row({ cameBack: { people: 0, open: 9 } }))).toBe('days still open');
  expect(cameBackCell(row({ cameBack: { people: 0, open: 2 } }))).toBe('0 so far');
  expect(cameBackCell(row({ signups: 0 }))).toBe('-');
});

test('what Shawarma did, from how the reply ended; a sound in words, never its id', () => {
  expect(askOutcome('change', 'gm_choir_aahs')).toBe('Used a choir sound instead');
  expect(askOutcome('change', '')).toBe('Made the change without a voice');
  expect(askOutcome('words', '')).toBe('Answered in words, changed nothing');
  expect(askOutcome('cut', '')).toBe('The reply failed');
  expect(askOutcome('none', '')).toBe('No reply was saved');
  expect(askOutcome(null, '')).toBe('Not known yet');
});

const REPORT: Week2Report = {
  now: '2026-12-05T12:00:00.000Z', anchor: ANCHOR, loggingSince: '2026-11-10T09:00:00.000Z',
  cards: { baseline: { worked: 0, full: 10 }, newestFull: { key: '2026-11-17', worked: 2, full: 9 }, signups4w: 33, voiceAsks4w: 4 },
  rows: [row(), BASE],
  asks: [
    { at: '2026-12-03T10:00:00.000Z', userId: 'u-1', week: '2026-11-17', kind: 'singing', outcome: 'change', usedInstead: 'gm_choir_aahs' },
    { at: '2026-10-26T10:00:00.000Z', userId: 'u-2', week: 'baseline', kind: 'sung_words', outcome: null, usedInstead: '' },
  ],
  limitCard: { shown: 1, upgradeTapped: 0 },
};
const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

test('Retention: the week-2 headline first, then one cohort row per sign-up week with short labels and shares', () => {
  const html = renderToStaticMarkup(<RetentionView r={REPORT} />);
  const t = text(html);
  expect(t).toContain('|Week-2 retention|22%|2 of 9 came back on days 7–13|');
  expect(t).toContain('|Week-1 return|24%|5 of 21 came back on days 1–6|');
  expect([...html.matchAll(/<th[^>]*>([^<]+)/g)].map((m) => m[1].trim())).toEqual(['Signed up', 'People', 'First track', 'Kept a change', 'Back days 1–6', 'Back days 7–13']);
  expect(t).toContain('|17 to 23 Nov|9|89%|56%|33%|22%|');
  expect(t).toContain('|Before 10 Nov|12|92%|50%|17%|0%|');
  expect(html).toContain('title="8 of 9"');
  expect(html).toContain('title="2 of the 9 whose days 7–13 are over"');
  expect(t).not.toMatch(/week 2|\bturns?\b|\bcut\b|baseline/i);
});

test('Retention with nothing full yet: dashes, and "open" for days not over', () => {
  const open = row({ signups: 4, cameBack: { people: 0, open: 4 }, week2: { worked: 0, full: 0, workedSoFar: 0, started: 0 } });
  const t = text(renderToStaticMarkup(<RetentionView r={{ ...REPORT, rows: [open], cards: { ...REPORT.cards, newestFull: null, baseline: { worked: 0, full: 0 } } }} />));
  expect(t).toContain('|Week-2 retention|–|no full cohort yet|');
  expect(t).toContain('|17 to 23 Nov|4|');
  expect(t).toContain('|open|open|');
});

// ---- the Mail block (the come-back mails; server/src/email/comeback.ts) ----

const kind = (k: 'day1' | 'day3' | 'day7', o: Partial<ComebackMailReport['kinds'][number]> = {}): ComebackMailReport['kinds'][number] =>
  ({ kind: k, sent: 0, withVersion: 0, opened: 0, unsubscribed: 0, bounced: 0, complained: 0, failed: 0, workedAfter: 0, paused: null, ...o });
const MAIL: ComebackMailReport = {
  on: true, mailOn: true, since: '2026-11-20T00:00:00.000Z', versionDailyCapUsd: 0.25, versionSpentTodayUsd: 0.0123,
  kinds: [kind('day1', { sent: 12, opened: 4, unsubscribed: 1, workedAfter: 3 }), kind('day3', { sent: 7, withVersion: 5, opened: 2, failed: 1 }), kind('day7', { sent: 2, opened: 1 })],
};

test('Emails and push: totals first, then one row per email with sent, opened, came back; the state as a pill', () => {
  const html = renderToStaticMarkup(<EmailsView m={MAIL} p={null} view="email" onView={() => {}} />);
  const t = text(html);
  expect(t).toContain('|Emails sent|21|come-back emails on|');
  expect(t).toContain('|Opened the link|7|33% of sent|');
  expect(t).toContain('|Day 1|12|4|3|1|0|0|');
  expect(t).toContain('|Day 3|5 with a new version · 1 not sent|7|2|0|0|0|0|');
  expect(t).toContain('|Day 7|only to people who opened an earlier mail|2|1|0|0|0|0|');
  expect(t).toContain('|On|');
});

test('the mail\'s state says why nothing goes: the switch off, email off, held off for want of the bounce reports', () => {
  expect(mailState(MAIL)).toEqual({ label: 'on', off: false });
  expect(mailState({ ...MAIL, on: false })).toEqual({ label: 'off', off: true });
  expect(mailState({ ...MAIL, mailOn: false })).toEqual({ label: 'on, but email is off', off: true });
  expect(mailState({ on: false, mailOn: true, blocked: 'no_webhook_secret' })).toEqual({ label: 'held off', off: true });
  const off = text(renderToStaticMarkup(<EmailsView m={{ ...MAIL, on: false }} p={null} view="email" onView={() => {}} />));
  expect(off).toContain('|Off: off|');
  const paused = text(renderToStaticMarkup(<EmailsView m={{ ...MAIL, kinds: [kind('day1', { sent: 60, unsubscribed: 3, paused: 'unsubscribes' }), kind('day3', { sent: 4, complained: 1, paused: 'complaints' }), kind('day7')] }} p={null} view="email" onView={() => {}} />));
  expect(paused).toContain('|Day 1|paused: unsubscribes above 2%|60|');
  expect(paused).toContain('|Day 3|paused: a spam complaint|4|');
});

// ---- the weekly mail and this week's idea (server/src/email/weekly.ts, server/src/week/idea.ts) ----

const WEEKLY: NonNullable<ComebackMailReport['weekly']> = {
  kind: 'weekly', on: true, sent: 9, opened: 3, unsubscribed: 1, bounced: 0, complained: 0, failed: 0, workedAfter: 2, paused: null,
  week: '2026-11-16', idea: { en: 'oud for a quiet night', ar: 'عود لليلة هادية' }, madeThisWeek: 4,
};

test('the weekly email is one more row; its own switch off or paused is said in its row', () => {
  const t = text(renderToStaticMarkup(<EmailsView m={{ ...MAIL, weekly: WEEKLY }} p={null} view="email" onView={() => {}} />));
  expect(t).toContain('|Weekly|Mondays, to people who used a link or came back|9|3|2|1|0|0|');
  expect(text(renderToStaticMarkup(<EmailsView m={{ ...MAIL, weekly: { ...WEEKLY, on: false, sent: 0, opened: 0, unsubscribed: 0, workedAfter: 0 } }} p={null} view="email" onView={() => {}} />)))
    .toContain('|Weekly|off: it needs Weekly mail on in Settings too|0|0|0|0|0|0|');
  expect(text(renderToStaticMarkup(<EmailsView m={{ ...MAIL, weekly: { ...WEEKLY, paused: 'complaints' } }} p={null} view="email" onView={() => {}} />))).toContain('|Weekly|paused: a spam complaint|');
  expect(text(renderToStaticMarkup(<EmailsView m={MAIL} p={null} view="email" onView={() => {}} />))).not.toContain('Weekly');
});

test('push: devices and per message sent, reached, opened', () => {
  const p = { on: true, why: null, devices: 3, people: 2, kinds: [{ kind: 'friend' as const, sent: 4, delivered: 3, opened: 1 }, { kind: 'free' as const, sent: 2, delivered: 2, opened: 0 }], turnedOff: { device: 0, friend: 0, free: 0 }, gone: 0 };
  const t = text(renderToStaticMarkup(<EmailsView m={null} p={p} view="push" onView={() => {}} />));
  expect(t).toContain('|Push devices|3|2 people said yes|');
  expect(t).toContain('|A friend changed the track|4|3|1|');
  expect(t).toContain('|Free changes are back|2|2|0|');
});

const IDEAS: WeekIdeasReport = {
  max: 60, madeThisWeek: 4,
  weeks: [
    { week: '2026-11-16', from: '2026-11-16T00:00:00.000Z', owner: null, list: { en: 'oud for a quiet night', ar: 'عود لليلة هادية' }, shown: { en: 'oud for a quiet night', ar: 'عود لليلة هادية' } },
    { week: '2026-11-23', from: '2026-11-23T00:00:00.000Z', owner: { en: 'a beat for a sandstorm', ar: 'إيقاع لعاصفة رمل' }, list: { en: 'a slow piano to study with', ar: 'بيانو هادي للمذاكرة' }, shown: { en: 'a beat for a sandstorm', ar: 'إيقاع لعاصفة رمل' } },
  ],
};

test('the field for this week\'s idea: this week and the next, each with both languages, what people see, and where it comes from', () => {
  expect(weekIdeaLabel(IDEAS.weeks[0], 0)).toBe('This week, from 16 Nov');
  expect(weekIdeaLabel(IDEAS.weeks[1], 1)).toBe('Next week, from 23 Nov');
  expect(ideaPreview({ en: 'a beat for rain', ar: 'إيقاع للمطر' })).toEqual({ en: 'This week: a beat for rain', ar: 'هالأسبوع: إيقاع للمطر', subject: 'This week: a beat for rain' });
  const html = renderToStaticMarkup(<WeekIdeaField r={IDEAS} onSave={async () => {}} />);
  const t = text(html);
  expect(t).toContain('|This week’s idea|');
  expect(t).toContain('|This week, from 16 Nov|');
  expect(t).toContain('|Next week, from 23 Nov|');
  // the first has none of the owner's: the list's idea shows, and the boxes are empty with the list's words as a hint
  expect(t).toContain('|From the list|');
  expect(t).toContain('|Yours|');
  expect(html).toContain('placeholder="oud for a quiet night"');
  expect(html).toContain('value="a beat for a sandstorm"');
  expect(html).toMatch(/<input[^>]*dir="rtl"[^>]*value="إيقاع لعاصفة رمل"/);
  expect(html.match(/maxLength="60"/g)).toHaveLength(4);
  // the preview: the chip's words in both languages
  expect(t).toContain('|This week: oud for a quiet night|');
  expect(t).toContain('|هالأسبوع: عود لليلة هادية|');
  expect(t).toContain('|This week: a beat for a sandstorm|');
  // one way to save and one way back to the list, only where there is something of the owner's
  expect(html.match(/>Save<\/button>/g)).toHaveLength(2);
  expect(html.match(/>Use the list’s idea<\/button>/g)).toHaveLength(1);
});

test('the time to first sound: the median of new tracks as a stat, none from an older server', () => {
  expect(text(renderToStaticMarkup(<RetentionView r={REPORT} />))).toContain('|Time to first sound|–|');
  const speed = {
    days: 28,
    newTracks: { replies: 12, heard: 11, firstSoundMedianMs: 1840, finishedMedianMs: 27400, under10s: 10 },
    changes: { replies: 1, heard: 0, firstSoundMedianMs: null, finishedMedianMs: 9200, under10s: 0 },
  };
  expect(text(renderToStaticMarkup(<RetentionView r={{ ...REPORT, speed }} />))).toContain('|Time to first sound|1.8 s|median, new tracks|');
  expect(speedWords({ replies: 0, heard: 0, firstSoundMedianMs: null, finishedMedianMs: null, under10s: 0 })).toBe('none yet');
});
