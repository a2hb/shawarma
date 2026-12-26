// The Week 2 table's numbers, column by column, from a seeded database: who is counted, the sign-up weeks (UTC),
// days 1 to 6 and days 7 to 13 with their edges, why turns ended, what is "not logged", and the cards.
import { expect, test } from 'vitest';
import { countTasteReply } from '../billing/allowance';
import { FREE_TASTE } from '../billing/plans';
import { useKit } from '../testkit';
import { recordMoment, week2Report, WEEK2_ANCHOR, type Week2Report } from './week2';

const kit = useKit();
const H = 3600e3;
const at = (iso: string) => new Date(iso);
const plus = (d: Date, hours: number) => new Date(d.getTime() + hours * H);
/** Nobody of the house but the test kit's own local owner (made at the real time of the test run). */
const NONE = new Set<string>(['owner@localhost']);
/** Logging "started" long ago unless a test says otherwise. */
const LOGGED = { loggingSince: at('2026-01-01T00:00:00Z') };

let n = 0;
async function user(signedUp: Date, email = `u${++n}@example.com`): Promise<string> {
  return (await kit().db.query<{ id: string }>('insert into users (email, created_at) values ($1, $2) returning id', [email, signedUp])).rows[0].id;
}
async function project(owner: string, created: Date): Promise<string> {
  return (await kit().db.query<{ id: string }>(`insert into projects (owner_id, slug, name, code, created_at) values ($1, $2, 'T', 's("bd")', $3) returning id`, [owner, `t${++n}`, created])).rows[0].id;
}
async function entry(projectId: string, role: string, when: Date, body: object = {}): Promise<void> {
  await kit().db.query('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [projectId, role, JSON.stringify(body), when]);
}
async function version(projectId: string, source: string, when: Date): Promise<void> {
  await kit().db.query(`insert into versions (project_id, seq, code, source, created_at) values ($1, $2, 'x', $3, $4)`, [projectId, ++n, source, when]);
}
const rowOf = (r: Week2Report, key: string) => r.rows.find((x) => x.key === key)!;

test('the anchor is 10 November 2026 (UTC); rows are 7-day weeks from it, newest first, then the baseline', async () => {
  expect(WEEK2_ANCHOR.toISOString()).toBe('2026-11-10T00:00:00.000Z');
  const r = await week2Report(kit().db, at('2026-11-25T12:00:00Z'), NONE, LOGGED);
  expect(r.rows.map((x) => [x.key, x.from, x.to, x.baseline])).toEqual([
    ['2026-11-24', '2026-11-24', '2026-11-30', false],
    ['2026-11-17', '2026-11-17', '2026-11-23', false],
    ['2026-11-10', '2026-11-10', '2026-11-16', false],
    ['baseline', null, '2026-11-09', true],
  ]);
  expect(r.rows.every((x) => x.signups === 0 && x.week2.opensAt === null)).toBe(true);
  // before the first week has begun there is only the baseline
  expect((await week2Report(kit().db, at('2026-11-09T23:00:00Z'), NONE, LOGGED)).rows.map((x) => x.key)).toEqual(['baseline']);
});

test('sign-ups: each account in the week of its UTC sign-up time, whatever the time zone of the database session', async () => {
  const db = kit().db;
  await user(at('2026-11-09T23:59:59Z'));            // baseline, one second before the first week
  await user(at('2026-11-10T00:00:00Z'));            // first week, on its first instant
  await user(at('2026-11-16T23:59:59.999Z'));        // first week, its last instant (already Tuesday in Riyadh and Auckland)
  await user(at('2026-11-17T00:00:00Z'));            // second week
  await user(at('2026-11-17T02:30:00+03:00'));       // 16 Nov 23:30 UTC: first week
  await user(at('2026-12-01T00:00:00Z'));            // after `now`: not there yet
  const now = at('2026-11-20T00:00:00Z');
  const want = [['2026-11-17', 1], ['2026-11-10', 3], ['baseline', 1]];
  expect((await week2Report(db, now, NONE, LOGGED)).rows.map((x) => [x.key, x.signups])).toEqual(want);
  for (const zone of ['Asia/Riyadh', 'Pacific/Auckland', 'America/Los_Angeles']) {
    const c = await db.connect();
    try {
      await c.query(`set time zone '${zone}'`);
      const r = await week2Report(c, now, NONE, LOGGED);
      expect(r.rows.map((x) => [x.key, x.signups]), zone).toEqual(want);
      expect(r.cards.signups4w, zone).toBe(5);
    } finally { await c.query('reset time zone'); c.release(); }
  }
});

test('the house, the admins and the live check are not people', async () => {
  const db = kit().db;
  await user(at('2026-11-11T10:00:00Z'), 'Owner@Example.com');
  await user(at('2026-11-11T10:00:00Z'), 'check@shawarma.invalid');
  const real = await user(at('2026-11-11T10:00:00Z'), 'person@example.com');
  await db.query(`insert into voice_asks (user_id, kind, created_at) select id, 'singing', '2026-11-11T11:00:00Z' from users`);
  const r = await week2Report(db, at('2026-11-12T00:00:00Z'), new Set(['owner@example.com', 'owner@localhost']), LOGGED);
  expect(rowOf(r, '2026-11-10')).toMatchObject({ signups: 1, voiceAsks: 1 });
  expect(r.cards).toMatchObject({ signups4w: 1, voiceAsks4w: 1 });
  expect(r.asks.map((a) => a.userId)).toEqual([real]);
});

test('first request, first sound, first kept change: people, not rows', async () => {
  const db = kit().db;
  const s = at('2026-11-11T10:00:00Z');
  const quiet = await user(s);                         // signed up, did nothing
  const asked = await user(s);                         // two requests, nothing kept
  const kept = await user(s);                          // kept two changes (a version from the chat)
  const decided = await user(s);                       // an accepted decision whose version is gone
  const rejected = await user(s);                      // only rejected
  await project(quiet, s);
  const pa = await project(asked, s);
  await entry(pa, 'user', plus(s, 1), { text: 'a' });
  await entry(pa, 'user', plus(s, 2), { text: 'b' });
  const pk = await project(kept, s);
  await entry(pk, 'user', plus(s, 1));
  await version(pk, 'ai', plus(s, 1.1));
  await version(pk, 'ai', plus(s, 1.2));
  const pd = await project(decided, s);
  await entry(pd, 'user', plus(s, 1));
  await entry(pd, 'decision', plus(s, 1.1), { status: 'accepted' });
  const pr = await project(rejected, s);
  await entry(pr, 'user', plus(s, 1));
  await entry(pr, 'decision', plus(s, 1.1), { status: 'rejected' });
  await version(pr, 'manual', plus(s, 1.2));           // an edit by hand is not a kept change
  expect(await recordMoment(db, kept, 'first_sound', plus(s, 0.5))).toBe(true);
  expect(await recordMoment(db, kept, 'first_sound', plus(s, 30))).toBe(false);   // once per account, ever
  await recordMoment(db, asked, 'first_sound', plus(s, 0.6));
  const r = rowOf(await week2Report(db, plus(s, 3), NONE, LOGGED), '2026-11-10');
  expect(r).toMatchObject({ signups: 5, firstRequest: 4, firstSound: 2, firstKept: 2 });
  // nothing from after `now` is counted
  expect(rowOf(await week2Report(db, plus(s, 0.55), NONE, LOGGED), '2026-11-10')).toMatchObject({ signups: 5, firstRequest: 0, firstSound: 1, firstKept: 0 });
});

test('came back on days 1 to 6: work from hour 24 up to hour 168 after the sign-up time', async () => {
  const db = kit().db;
  const s = at('2026-11-10T21:37:49Z');
  const mk = async (hours: number | null, what: 'request' | 'version' | 'project' = 'request') => {
    const u = await user(s);
    const p = await project(u, s);                     // the first track, at sign-up: day 0
    if (hours === null) return u;
    if (what === 'request') await entry(p, 'user', plus(s, hours));
    if (what === 'version') await version(p, 'manual', plus(s, hours));
    if (what === 'project') await project(u, plus(s, hours));
    return u;
  };
  await mk(null);                 // never again
  await mk(23.999);               // still day 0 (it is the next UTC date already: not a return)
  await mk(24);                   // the first instant of day 1: in
  await mk(100, 'version');       // an edit by hand on day 4: in
  await mk(167.999, 'project');   // a new track at the end of day 6: in
  await mk(168);                  // day 7: not days 1 to 6
  const u = await mk(30);
  // an AI reply or a decision alone is not the person's work
  const late = await user(s);
  const lp = await project(late, s);
  await entry(lp, 'assistant', plus(s, 50), { text: 'late reply' });
  await entry(lp, 'proposal', plus(s, 50), {});
  const r = rowOf(await week2Report(db, plus(s, 400), NONE, LOGGED), '2026-11-10');
  expect(r.signups).toBe(8);
  expect(r.cameBack).toEqual({ people: 4, open: 0 });
  // while some accounts are still inside their first days
  const early = rowOf(await week2Report(db, plus(s, 31), NONE, LOGGED), '2026-11-10');
  expect(early.cameBack).toEqual({ people: 2, open: 8 });
  expect(u).toBeTruthy();
});

test('the goal, days 7 to 13: work from hour 168 up to hour 336; "full" only when hour 336 has passed', async () => {
  const db = kit().db;
  const s = at('2026-11-12T23:50:00Z');
  const mk = async (hours: number[], signedUp = s) => {
    const u = await user(signedUp);
    const p = await project(u, signedUp);
    for (const h of hours) await entry(p, 'user', plus(signedUp, h));
    return u;
  };
  await mk([]);                       // nothing
  await mk([1, 30, 167.9999]);        // busy until the end of day 6: not week 2
  await mk([168]);                    // the first instant of day 7: in
  await mk([250]);                    // in
  await mk([335.9999]);               // the end of day 13: in
  await mk([336]);                    // day 14: out
  await mk([500]);                    // week 4: out
  const end = plus(s, 336);
  const done = rowOf(await week2Report(db, plus(s, 600), NONE, LOGGED), '2026-11-10');
  expect(done.signups).toBe(7);
  expect(done.week2).toEqual({ worked: 3, full: 7, workedSoFar: 3, started: 7, opensAt: plus(s, 168).toISOString(), closesAt: end.toISOString() });
  // one millisecond before the last account's day 13 ends, nobody is "full"; at that instant all are
  expect(rowOf(await week2Report(db, new Date(end.getTime() - 1), NONE, LOGGED), '2026-11-10').week2).toMatchObject({ worked: 0, full: 0, workedSoFar: 3, started: 7 });
  expect(rowOf(await week2Report(db, end, NONE, LOGGED), '2026-11-10').week2).toMatchObject({ worked: 3, full: 7 });
  // during day 9: the window is open, one has worked so far
  expect(rowOf(await week2Report(db, plus(s, 200), NONE, LOGGED), '2026-11-10').week2).toMatchObject({ worked: 0, full: 0, workedSoFar: 1, started: 7 });
  // before day 7: not started
  expect(rowOf(await week2Report(db, plus(s, 100), NONE, LOGGED), '2026-11-10').week2).toMatchObject({ worked: 0, full: 0, workedSoFar: 0, started: 0 });
  // a later sign-up in the same week keeps the row open: full counts only the finished accounts
  await mk([170], plus(s, 48));
  const mixed = rowOf(await week2Report(db, plus(s, 340), NONE, LOGGED), '2026-11-10');
  expect(mixed.week2).toMatchObject({ worked: 3, full: 7, workedSoFar: 4, started: 8, closesAt: plus(s, 48 + 336).toISOString() });
  // the same numbers in a session on another time zone
  const c = await db.connect();
  try {
    await c.query(`set time zone 'Pacific/Auckland'`);
    expect(rowOf(await week2Report(c, plus(s, 600), NONE, LOGGED), '2026-11-10').week2).toMatchObject({ worked: 4, full: 8 });
  } finally { await c.query('reset time zone'); c.release(); }
});

test('the baseline of a small group: 6 sign-ups before the anchor, 4 with a full week 2, 0 of them worked', async () => {
  const db = kit().db;
  for (const d of ['10-19', '10-20', '10-22', '10-25', '10-30', '11-01']) {
    const s = at(`2026-${d}T12:00:00Z`);
    const u = await user(s);
    await entry(await project(u, s), 'user', plus(s, 0.1));
  }
  const r = await week2Report(db, at('2026-11-10T08:00:00Z'), NONE);
  expect(r.rows.map((x) => x.key)).toEqual(['2026-11-10', 'baseline']);
  expect(rowOf(r, 'baseline')).toMatchObject({ signups: 6, firstRequest: 6, week2: { worked: 0, full: 4, started: 6 }, cameBack: { people: 0, open: 0 } });
  expect(r.cards.baseline).toEqual({ worked: 0, full: 4 });
  expect(r.cards.newestFull).toBeNull();
});

test('why turns ended: cut, limit, left; each turn once', async () => {
  const db = kit().db;
  const s = at('2026-11-11T10:00:00Z');
  const m = (min: number) => new Date(s.getTime() + min * 60e3);
  const u = await user(s);
  const p = await project(u, s);
  // turn 1: a whole reply, the person goes on two minutes later: no end to count
  await entry(p, 'user', m(1));
  await entry(p, 'assistant', m(2), { text: 'ok' });
  await entry(p, 'proposal', m(2), { id: 'a' });
  // turn 2: cut (a partial change); a message added during the reply is the same turn
  await entry(p, 'user', m(4));
  await entry(p, 'user', m(4.5), { steered: true });
  await entry(p, 'proposal', m(5), { id: 'b', partial: true });
  // turn 3: cut (only an error line)
  await entry(p, 'user', m(6));
  await entry(p, 'assistant', m(7), { text: '[error] it broke' });
  // turn 4: cut (no reply was ever saved)
  await entry(p, 'user', m(8));
  // turn 5: a whole reply, kept by a tap (a version from the chat), then nothing for 30 minutes: left
  await entry(p, 'user', m(10));
  await entry(p, 'proposal', m(11), { id: 'c' });
  await entry(p, 'decision', m(11.5), { status: 'accepted' });
  await version(p, 'ai', m(11.5));
  // turn 6, an hour later: whole reply, then an edit by hand 29 minutes later: went on
  await entry(p, 'user', m(70));
  await entry(p, 'assistant', m(71), { text: 'ok' });
  await version(p, 'manual', m(100));
  // turn 7: the reply that used the last free change; then nothing
  await entry(p, 'user', m(101));
  await entry(p, 'assistant', m(102), { text: 'ok' });
  await recordMoment(db, u, 'limit_reached', m(102));
  // another person in another week: one turn, left
  const v = await user(at('2026-11-18T10:00:00Z'));
  const pv = await project(v, at('2026-11-18T10:00:00Z'));
  await entry(pv, 'user', at('2026-11-18T10:01:00Z'));
  await entry(pv, 'assistant', at('2026-11-18T10:02:00Z'), { text: 'ok' });
  const r = await week2Report(db, at('2026-11-20T00:00:00Z'), NONE, LOGGED);
  expect(rowOf(r, '2026-11-10').turnEnds).toEqual({ turns: 7, cut: 3, limit: 1, left: 1 });
  expect(rowOf(r, '2026-11-17').turnEnds).toEqual({ turns: 1, cut: 0, limit: 0, left: 1 });
  // a reply that is cut AND used the last free change is counted as cut, once
  await recordMoment(db, u, 'limit_reached', m(5));
  expect(rowOf(await week2Report(db, at('2026-11-20T00:00:00Z'), NONE, LOGGED), '2026-11-10').turnEnds).toEqual({ turns: 7, cut: 3, limit: 1, left: 1 });
  // right after a reply nobody has "left" yet, and a request one minute old with no reply is not cut yet
  const w = await user(at('2026-11-19T10:00:00Z'));
  const pw = await project(w, at('2026-11-19T10:00:00Z'));
  await entry(pw, 'user', at('2026-11-19T23:40:00Z'));
  await entry(pw, 'assistant', at('2026-11-19T23:41:00Z'), { text: 'ok' });
  await entry(pw, 'user', at('2026-11-19T23:59:30Z'));
  expect(rowOf(await week2Report(db, at('2026-11-20T00:00:00Z'), NONE, LOGGED), '2026-11-17').turnEnds).toEqual({ turns: 3, cut: 0, limit: 0, left: 1 });
});

test('the server records "limit" itself when a reply uses the last free change', async () => {
  const db = kit().db;
  const u = await user(at('2026-11-11T10:00:00Z'));
  const moments = async () => (await db.query(`select kind from account_moments where user_id = $1`, [u])).rows.map((x) => x.kind);
  for (let i = 1; i < FREE_TASTE.replies; i++) await countTasteReply(db, u);
  expect(await moments()).toEqual([]);
  await countTasteReply(db, u);
  expect(await moments()).toEqual(['limit_reached']);
});

test('"not logged": first sound and the limit are null for rows that ended before the logging began', async () => {
  const db = kit().db;
  const old = await user(at('2026-11-03T10:00:00Z'));
  const first = await user(at('2026-11-11T10:00:00Z'));
  const second = await user(at('2026-11-18T10:00:00Z'));
  for (const u of [old, first, second]) await recordMoment(db, u, 'first_sound', at('2026-11-19T00:00:00Z'));
  const r = await week2Report(db, at('2026-11-20T00:00:00Z'), NONE, { loggingSince: at('2026-11-17T00:00:00Z') });
  expect(r.rows.map((x) => [x.key, x.firstSound, x.turnEnds.limit])).toEqual([['2026-11-17', 1, 0], ['2026-11-10', null, null], ['baseline', null, null]]);
  expect(r.loggingSince).toBe('2026-11-17T00:00:00.000Z');
  // by default the start is the time migration 056 ran (week2_state)
  const state = (await db.query<{ t: Date }>('select logging_since as t from week2_state')).rows[0].t;
  expect((await week2Report(db, at('2026-11-20T00:00:00Z'), NONE)).loggingSince).toBe(state.toISOString());
});

test('asks for a voice: counted on the asker\'s sign-up week; the list is newest first with the week and the outcome', async () => {
  const db = kit().db;
  const a = await user(at('2026-11-03T10:00:00Z'));
  const b = await user(at('2026-11-11T10:00:00Z'));
  const ask = (u: string, when: string, kind: string, outcome: string | null, used = '') =>
    db.query('insert into voice_asks (user_id, kind, outcome, used_instead, created_at) values ($1, $2, $3, $4, $5)', [u, kind, outcome, used, at(when)]);
  await ask(a, '2026-11-03T11:00:00Z', 'singing', 'change', 'gm_choir_aahs');
  await ask(a, '2026-12-05T11:00:00Z', 'sung_words', 'words');
  await ask(b, '2026-11-11T11:00:00Z', 'humming', null);
  await ask(b, '2026-12-25T11:00:00Z', 'voice', 'cut');   // after `now`
  const r = await week2Report(db, at('2026-12-10T00:00:00Z'), NONE, LOGGED);
  expect(rowOf(r, 'baseline').voiceAsks).toBe(2);
  expect(rowOf(r, '2026-11-10').voiceAsks).toBe(1);
  expect(r.cards.voiceAsks4w).toBe(1);
  expect(r.asks).toEqual([
    { at: '2026-12-05T11:00:00.000Z', userId: a, week: 'baseline', kind: 'sung_words', outcome: 'words', usedInstead: '' },
    { at: '2026-11-11T11:00:00.000Z', userId: b, week: '2026-11-10', kind: 'humming', outcome: null, usedInstead: '' },
    { at: '2026-11-03T11:00:00.000Z', userId: a, week: 'baseline', kind: 'singing', outcome: 'change', usedInstead: 'gm_choir_aahs' },
  ]);
});

test('the cards: the newest week whose every account finished day 13; the limit card seen and the upgrade taps, per person', async () => {
  const db = kit().db;
  const a = await user(at('2026-11-10T10:00:00Z'));
  const b = await user(at('2026-11-12T10:00:00Z'));
  const c = await user(at('2026-11-18T10:00:00Z'));
  await entry(await project(a, at('2026-11-10T10:00:00Z')), 'user', at('2026-11-19T10:00:00Z'));   // a worked on day 9
  // b's day 13 ends 26 Nov 10:00. Before it the first week is not "full"
  expect((await week2Report(db, at('2026-11-26T09:00:00Z'), NONE, LOGGED)).cards.newestFull).toBeNull();
  const r = await week2Report(db, at('2026-11-26T10:00:00Z'), NONE, LOGGED);
  expect(r.cards.newestFull).toEqual({ key: '2026-11-10', worked: 1, full: 2 });
  expect(r.cards.signups4w).toBe(3);
  // moments: once per person per UTC day, counted as people
  expect(await recordMoment(db, a, 'limit_shown', at('2026-11-10T11:00:00Z'))).toBe(true);
  expect(await recordMoment(db, a, 'limit_shown', at('2026-11-10T23:59:00Z'))).toBe(false);
  expect(await recordMoment(db, a, 'limit_shown', at('2026-11-11T00:00:00Z'))).toBe(true);
  await recordMoment(db, c, 'limit_shown', at('2026-11-18T11:00:00Z'));
  await recordMoment(db, c, 'upgrade_tapped', at('2026-11-18T11:01:00Z'));
  expect((await week2Report(db, at('2026-11-26T10:00:00Z'), NONE, LOGGED)).limitCard).toEqual({ shown: 2, upgradeTapped: 1 });
  expect(b).toBeTruthy();
});

test('the once-a-day moments stay one a day under parallel posts: the database refuses a second', async () => {
  const db = kit().db;
  const a = await user(at('2026-11-10T10:00:00Z'));
  const day = async (kind: string) => (await db.query<{ n: number }>('select count(*)::int as n from account_moments where user_id = $1 and kind = $2', [a, kind])).rows[0].n;
  // 20 at once (two tabs opening, a double tap): one row, and no request fails
  for (const kind of ['limit_shown', 'upgrade_tapped', 'first_sound'] as const) {
    const made = await Promise.all(Array.from({ length: 20 }, () => recordMoment(db, a, kind, at('2026-11-12T11:00:00Z'))));
    expect(made.filter(Boolean), kind).toHaveLength(1);
    expect(await day(kind), kind).toBe(1);
  }
  // the rule is the database's own, not only the insert's check: a plain second row the same UTC day is refused
  const raw = (kind: string, when: string) => db.query('insert into account_moments (user_id, kind, created_at) values ($1, $2, $3)', [a, kind, at(when)]);
  await expect(raw('limit_shown', '2026-11-12T23:59:59Z')).rejects.toThrow(/unique|duplicate/i);
  await expect(raw('upgrade_tapped', '2026-11-12T00:00:00Z')).rejects.toThrow(/unique|duplicate/i);
  // the next UTC day is a new row; the server's own "limit reached" is every time
  await raw('limit_shown', '2026-11-13T00:00:00Z');
  expect(await day('limit_shown')).toBe(2);
  await raw('limit_reached', '2026-11-12T11:00:00Z');
  await raw('limit_reached', '2026-11-12T11:00:01Z');
  expect(await day('limit_reached')).toBe(2);
});

test('shared: people who shared a track, beside people who kept a change (the house and later shares left out)', async () => {
  const db = kit().db;
  let shares = 0;
  const share = async (owner: string, projectId: string, when: Date, stopped = false) => db.query(
    `insert into shares (id, project_id, owner_id, name, code, created_at, updated_at, stopped_at) values ($1, $2, $3, 'T', 'x', $4, $4, $5)`,
    ['abcdefgh'[shares++].repeat(6), projectId, owner, when, stopped ? when : null]);
  const a = await user(at('2026-11-10T10:00:00Z'));
  const b = await user(at('2026-11-11T10:00:00Z'));
  const c = await user(at('2026-11-12T10:00:00Z'));
  const house = await user(at('2026-11-10T10:00:00Z'), 'boss@example.com');
  const [pa, pa2, pb, pc, ph] = [await project(a, at('2026-11-10T10:00:00Z')), await project(a, at('2026-11-10T10:00:00Z')), await project(b, at('2026-11-11T10:00:00Z')), await project(c, at('2026-11-12T10:00:00Z')), await project(house, at('2026-11-10T10:00:00Z'))];
  for (const p of [pa, pb, pc, ph]) await version(p, 'ai', at('2026-11-12T12:00:00Z'));   // all four kept a change
  await share(a, pa, at('2026-11-12T13:00:00Z'));
  await share(a, pa2, at('2026-11-12T14:00:00Z'));            // two tracks, one person
  await share(b, pb, at('2026-11-12T15:00:00Z'), true);        // shared, then stopped: the tap still counts
  await share(c, pc, at('2026-11-20T10:00:00Z'));              // after the report's time
  await share(house, ph, at('2026-11-12T13:00:00Z'));
  const r = await week2Report(db, at('2026-11-13T10:00:00Z'), new Set([...NONE, 'boss@example.com']), LOGGED);
  expect(r.shared).toEqual({ people: 2, kept: 3 });
  expect((await week2Report(db, at('2026-11-21T10:00:00Z'), new Set([...NONE, 'boss@example.com']), LOGGED)).shared).toEqual({ people: 3, kept: 3 });
});
