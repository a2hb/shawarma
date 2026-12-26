// Asks for a voice: the word rule (English and Arabic), the log read from the chat (once per request, no text
// kept), and how the reply to each ask ended.
import { expect, test } from 'vitest';
import { createUser } from '../billing/testing';
import { useKit } from '../testkit';
import { fillVoiceOutcomes, scanVoiceAsks, scanVoiceAsksSoon, voiceAsk, VOICE_ASK_KINDS, VOICE_WORDS } from './voiceAsks';

const kit = useKit();

test('the rule: asks in English', () => {
  expect(voiceAsk('add a woman singing the chorus')).toBe('singing');
  expect(voiceAsk('Can someone SING on this?')).toBe('singing');
  expect(voiceAsk('I want a singer')).toBe('singing');
  expect(voiceAsk('write lyrics about my cat')).toBe('sung_words');
  expect(voiceAsk('a choir that sings words')).toBe('sung_words');
  expect(voiceAsk('sung words for a birthday')).toBe('sung_words');
  expect(voiceAsk('humming over the intro')).toBe('humming');
  expect(voiceAsk('put a rapper on the second verse')).toBe('rap');
  expect(voiceAsk('add vocals')).toBe('voice');
  expect(voiceAsk('a female voice in the back')).toBe('voice');
  expect(voiceAsk('make it a cappella')).toBe('singing');
});

test('the rule: asks in Arabic, with marks, prefixes and letter forms', () => {
  expect(voiceAsk('ابي واحد يغني')).toBe('singing');
  expect(voiceAsk('أبغى مغنية تغنّي الكوبليه')).toBe('singing');
  expect(voiceAsk('حط صوت المطرب')).toBe('singing');
  expect(voiceAsk('ضيف غناء')).toBe('singing');
  expect(voiceAsk('ابي كلمات للحن')).toBe('sung_words');
  expect(voiceAsk('لحن بالكلمات')).toBe('sung_words');
  expect(voiceAsk('ابي دندنة في البداية')).toBe('humming');
  expect(voiceAsk('ابي صوت بنت')).toBe('voice');
  expect(voiceAsk('موال في البداية')).toBe('singing');
});

test('the rule: not an ask', () => {
  for (const text of [
    'make the song faster', 'a sad song please', 'add a choir sound', 'more bass', 'a rap beat', 'trap drums', 'wrap it up',
    'no vocals please', 'instrumental only, without singing', "I don't want lyrics", 'add a singing bowl', 'better voice leading in the chords',
    'ابي اغنية حزينة', 'اغاني قديمة', 'زود الطبول', 'بدون غناء', 'لحن بدون كلمات', 'صوت العود اعلى', 'تراب',
    'thumb', 'chum', 'singular', 'using a piano', 'housing', '',
  ]) expect(voiceAsk(text), text).toBeNull();
});

test('the word list: every kind has English and Arabic words, all lower case', () => {
  for (const k of VOICE_ASK_KINDS) {
    expect(VOICE_WORDS[k].en.length, k).toBeGreaterThan(0);
    expect(VOICE_WORDS[k].ar.length, k).toBeGreaterThan(0);
    for (const w of VOICE_WORDS[k].en) { expect(w).toBe(w.toLowerCase()); expect(voiceAsk(`please ${w} now`), w).not.toBeNull(); }
    for (const w of VOICE_WORDS[k].ar) expect(voiceAsk(`ابي ${w} هنا`), w).not.toBeNull();
  }
});

async function project(owner: string, slug: string): Promise<string> {
  return (await kit().db.query<{ id: string }>(`insert into projects (owner_id, slug, name, code) values ($1, $2, $2, 's("bd")') returning id`, [owner, slug])).rows[0].id;
}
async function entry(projectId: string, role: string, body: object, at: Date): Promise<string> {
  return (await kit().db.query<{ id: string }>('insert into chat_entries (project_id, role, body, created_at) values ($1, $2, $3, $4) returning id', [projectId, role, JSON.stringify(body), at])).rows[0].id;
}
const asks = async () => (await kit().db.query('select * from voice_asks order by id')).rows;
const T = (min: number) => new Date(Date.parse('2026-11-12T10:00:00Z') + min * 60e3);

test('the log: each ask once, with its kind and time and no chat text; a second read adds nothing', async () => {
  const db = kit().db;
  await db.query('update week2_state set chat_scanned_id = 0');
  const u = await createUser(db, 'a@example.com');
  const p = await project(u, 'one');
  await entry(p, 'user', { text: 'make it faster' }, T(0));
  const e = await entry(p, 'user', { text: 'add a woman singing the chorus' }, T(1));
  await entry(p, 'assistant', { text: 'there is no singing yet, sing along yourself' }, T(2));   // a reply is never an ask
  await entry(p, 'user', { text: 'ابي كلمات', steered: true }, T(3));
  expect(await scanVoiceAsks(db)).toBe(2);
  expect(await scanVoiceAsks(db)).toBe(0);
  const rows = await asks();
  expect(rows.map((r) => [r.kind, r.user_id, r.project_id, r.created_at.toISOString(), r.outcome])).toEqual([
    ['singing', u, p, T(1).toISOString(), null],
    ['sung_words', u, p, T(3).toISOString(), null],
  ]);
  expect(rows[0].chat_entry_id).toBe(e);
  // nothing of what was typed is in the row
  expect(JSON.stringify(rows)).not.toMatch(/woman|chorus|كلمات/);
  // a later request is read from where the last read stopped
  await entry(p, 'user', { text: 'humming please' }, T(9));
  expect(await scanVoiceAsks(db)).toBe(1);
  // the log outlives the track
  await db.query('delete from projects where id = $1', [p]);
  expect((await asks()).map((r) => [r.kind, r.project_id])).toEqual([['singing', null], ['sung_words', null], ['humming', null]]);
});

test('how the reply ended: a change (with the sound played in its place), words only, cut, nothing, still open', async () => {
  const db = kit().db;
  await db.query('update week2_state set chat_scanned_id = 0');
  const u = await createUser(db, 'a@example.com');
  const p = await project(u, 'one');
  // 1: a change, and the assistant logged the sound it used in place
  await entry(p, 'user', { text: 'add a singer' }, T(0));
  await entry(p, 'assistant', { text: 'no singing yet' }, T(1));
  await entry(p, 'proposal', { id: 'p1', code: 'x' }, T(1));
  await db.query(`insert into sound_gaps (user_id, project_id, sound, used_instead, created_at) values ($1, $2, 'vocals', 'gm_choir_aahs', $3)`, [u, p, T(0.5)]);
  // 2: words only
  await entry(p, 'user', { text: 'can you sing?' }, T(5));
  await entry(p, 'assistant', { text: 'no' }, T(6));
  // 3: cut (a partial change)
  await entry(p, 'user', { text: 'lyrics please' }, T(10));
  await entry(p, 'proposal', { id: 'p2', code: 'x', partial: true }, T(11));
  // 4: cut (only an error line)
  await entry(p, 'user', { text: 'vocals' }, T(15));
  await entry(p, 'assistant', { text: '[error] it stopped' }, T(16));
  // 5: no reply saved, then the next request
  await entry(p, 'user', { text: 'humming' }, T(20));
  // 6: the newest, one minute old, no reply yet: stays open
  await entry(p, 'user', { text: 'a rapper' }, T(30));
  await scanVoiceAsks(db);
  await fillVoiceOutcomes(db, T(31));
  expect((await asks()).map((r) => [r.kind, r.outcome, r.used_instead])).toEqual([
    ['singing', 'change', 'gm_choir_aahs'], ['singing', 'words', ''], ['sung_words', 'cut', ''], ['voice', 'cut', ''], ['humming', 'none', ''], ['rap', null, ''],
  ]);
  // ten minutes later with still no reply: nothing came
  await fillVoiceOutcomes(db, T(41));
  expect((await asks()).at(-1).outcome).toBe('none');
});

test('the chat path starts a read and does not wait: one at a time, and a failed read is caught and reported', async () => {
  const db = kit().db;
  const u = kit().owner.id;
  const p = await project(u, 'soon');
  await entry(p, 'user', { text: 'add a singer' }, T(0));
  // the row is held: the read that starts cannot finish yet
  const holder = await db.connect();
  await holder.query('begin');
  await holder.query('select chat_scanned_id from week2_state for update');
  const errors: unknown[] = [];
  expect(scanVoiceAsksSoon(db, (e) => errors.push(e))).toBe(true);    // returns at once
  expect(scanVoiceAsksSoon(db, (e) => errors.push(e))).toBe(false);   // one is running: no second
  expect(await asks()).toHaveLength(0);
  await holder.query('rollback');
  holder.release();
  await expect.poll(async () => (await asks()).length).toBe(1);
  // finished: the next request starts a read again
  await expect.poll(() => scanVoiceAsksSoon(db, (e) => errors.push(e))).toBe(true);
  expect(errors).toEqual([]);

  // a read that fails never throws into the request: it is handed to the reporter, and the next one may start
  const broken = { connect: async () => { throw new Error('no connection'); } } as unknown as typeof db;
  expect(scanVoiceAsksSoon(broken, (e) => errors.push(e))).toBe(true);
  await expect.poll(() => errors.length).toBe(1);
  expect((errors[0] as Error).message).toBe('no connection');
  await expect.poll(() => scanVoiceAsksSoon(broken, () => {})).toBe(true);
});
