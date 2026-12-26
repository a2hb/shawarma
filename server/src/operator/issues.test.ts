// What users struggle with (operator/issues.ts): sound gaps, frustration as the router read it, failed and rejected
// changes, and "Report this problem" reports. Counts only, except the reports (people's own words, sent to us on
// purpose).
import { expect, test } from 'vitest';
import { createUser } from '../billing/testing';
import { useKit } from '../testkit';
import { userIssues } from './issues';

const kit = useKit();
const now = new Date('2026-10-26T18:00:00Z');
const at = (h: number) => new Date(now.getTime() - h * 36e5);

test('sound gaps ranked by people, then asks; frustration by reason; failed and rejected changes; reports newest first', async () => {
  const db = kit().db;
  const a = await createUser(db, 'a@example.com'), b = await createUser(db, 'b@example.com');
  const song = (await db.query(`insert into projects (owner_id, slug, name, code) values ($1, 'song', 'Song', '') returning id`, [a])).rows[0].id;
  const gap = (u: string, sound: string, used = '', h = 1, kind = 'sound') =>
    db.query('insert into sound_gaps (user_id, project_id, sound, kind, used_instead, created_at) values ($1, $2, $3, $4, $5, $6)', [u, song, sound, kind, used, at(h)]);
  await gap(a, 'oud', 'gm_sitar'); await gap(b, 'oud', 'gm_acoustic_guitar_nylon'); await gap(a, 'oud', 'gm_sitar');
  await gap(a, 'ney', 'gm_shakuhachi'); await gap(b, 'glide', '', 1, 'effect');
  await gap(b, 'kalimba', '', 24 * 40);   // outside the window
  const turn = (u: string, unhappy: boolean, issue: string | null, extra: { repeat?: boolean; undone?: boolean } = {}, h = 1) =>
    db.query(`insert into route_events (user_id, project_id, tier, unhappy, issue, undone, repeat, model, effort, reason, created_at)
      values ($1, $2, 'small', $3, $4, $5, $6, 'm', 'low', 'r', $7)`, [u, song, unhappy, issue, extra.undone ?? false, extra.repeat ?? false, at(h)]);
  await turn(a, false, null); await turn(a, true, 'wrong_result', { repeat: true }); await turn(a, true, 'wrong_result', { undone: true });
  await turn(b, true, 'angry'); await turn(b, true, null);
  const entry = (role: string, body: object, h = 1) => db.query('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4)', [song, role, JSON.stringify(body), at(h)]);
  await entry('assistant', { text: '[error] The reply was cut off (max tokens).' }); await entry('assistant', { text: 'Done.' });
  await entry('decision', { status: 'rejected' }); await entry('decision', { status: 'accepted' });
  await db.query('insert into user_reports (user_id, page, text, created_at) values ($1, $2, $3, $4), ($1, $2, $5, $6)', [b, '/contact', 'older', at(3), 'newer', at(2)]);

  const r = await userIssues(db, 30, now);
  expect(r.soundGaps).toEqual([
    { sound: 'oud', kind: 'sound', asks: 3, people: 2, usedInstead: ['gm_acoustic_guitar_nylon', 'gm_sitar'] },
    { sound: 'glide', kind: 'effect', asks: 1, people: 1, usedInstead: [] },
    { sound: 'ney', kind: 'sound', asks: 1, people: 1, usedInstead: ['gm_shakuhachi'] },
  ]);
  expect(r.frustration).toMatchObject({
    turns: 5, unhappy: 4, people: 2, byIssue: { wrong_result: 2, angry: 1, unknown: 1 }, repeats: 1, undone: 1,
    failedReplies: 1, rejectedChanges: 1, acceptedChanges: 1, songsWithSeveral: 1,
  });
  expect(r.reports.map((x) => x.text)).toEqual(['newer', 'older']);
  expect(JSON.stringify(r)).not.toContain('example.com');   // nobody named
});

test('a gap the library now fills leaves the list: same name, any case, plurals, a kit family or a GM name; effects Shawarma added too', async () => {
  const db = kit().db;
  const a = await createUser(db, 'a@example.com');
  const song = (await db.query(`insert into projects (owner_id, slug, name, code) values ($1, 'song', 'Song', '') returning id`, [a])).rows[0].id;
  // a day apart: one person logs at most 5 gaps in 24 hours (migration 050)
  let n = 0;
  const gap = (sound: string, kind = 'sound') =>
    db.query('insert into sound_gaps (user_id, project_id, sound, kind, used_instead, created_at) values ($1, $2, $3, $4, $5, $6)', [a, song, sound, kind, '', at(1 + 25 * n++)]);
  for (const s of ['Oud', 'bongos', 'conga drum', 'ney', 'kalimba', 'theremin', 'sung vocals with lyrics', 'sitar ']) await gap(s);
  await gap('glide', 'effect'); await gap('portamento', 'effect'); await gap('tape stop', 'effect');
  // the rain loops, under the words people use for rain (an alias list: "rainfall" is no sound name)
  for (const s of ['rain', 'Rainfall', 'heavy rain sounds', 'مطر', 'drizzle']) await gap(s);
  const library = new Set(['oud', 'bongo_high', 'bongo_low', 'conga', 'conga_open', 'ney', 'gm_kalimba', 'gm_sitar', 'voice', 'voice_ah', 'sawtooth', 'rain', 'rain_light']);
  const r = await userIssues(db, 30, now, library);
  expect(r.soundGaps.map((g) => g.sound).sort()).toEqual(['sung vocals with lyrics', 'tape stop', 'theremin']);
  // with no library (the check service is down), nothing is hidden
  expect((await userIssues(db, 30, now)).soundGaps).toHaveLength(16);
});
