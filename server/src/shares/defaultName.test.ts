// The default public name ("Share after Keep"): the first share of an account gives it a made-up name ("Quiet Fox
// 27"), so nobody is stopped at a nickname box.
import { Hono } from 'hono';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import type { AppEnv } from '../auth/context';
import { ensureUser } from '../auth/context';
import { createLimiter } from '../auth/limits';
import { headerUser, useKit } from '../testkit';
import { DEFAULT_NAME, giveDefaultName, makeDefaultName, NAME_FIRST, NAME_SECOND } from './defaultName';
import { registerShares } from './routes';
import { cleanNickname, nicknameOf, publicShare, reservedNickname, setNickname, shareProject } from './shares';
import { tempDir } from '../testing/tmp';

const kit = useKit();
const NOW = new Date('2026-11-10T10:00:00Z');

async function app(as = 'owner@localhost') {
  const a = new Hono<AppEnv>();
  a.use('/api/*', async (c, next) => (c.req.header('x-anon') ? next() : headerUser(kit().db, as)(c, next)));
  registerShares(a, {
    db: kit().db, store: kit().store, limiter: createLimiter(kit().db, { enabled: false }), adminEmails: new Set(['admin@example.com']),
    publicUrl: 'https://shawarma.test', cacheDir: await tempDir('share-cache-'), secureCookies: true,
    alert: async () => {}, precheck: async () => ({ hang: false }), now: () => NOW,
  });
  return a;
}
const json = (method: string, body?: unknown, headers: Record<string, string> = {}) => ({
  method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

test('the word list: plain single words, every pair a clean nickname that is not kept for Shawarma', () => {
  expect(NAME_FIRST.length).toBeGreaterThanOrEqual(30);
  expect(NAME_SECOND.length).toBeGreaterThanOrEqual(30);
  for (const w of [...NAME_FIRST, ...NAME_SECOND]) expect(w).toMatch(/^[A-Z][a-z]{2,8}$/);
  expect(new Set(NAME_FIRST).size).toBe(NAME_FIRST.length);
  expect(new Set(NAME_SECOND).size).toBe(NAME_SECOND.length);
  // words that read badly in an English or an Arabic setting (insults by animal, drink, faith, the body) are not in it
  const never = ['pig', 'hog', 'boar', 'dog', 'hound', 'donkey', 'mule', 'monkey', 'ape', 'snake', 'rat', 'crow', 'owl', 'cow', 'goat', 'sheep', 'cock', 'tit', 'beaver',
    'wine', 'beer', 'drunk', 'high', 'holy', 'angel', 'devil', 'demon', 'god', 'prophet', 'naked', 'hot', 'wet', 'hard', 'dirty', 'wild', 'gay', 'fat', 'dumb', 'crazy', 'mad', 'dark', 'black', 'white', 'yellow', 'red'];
  const all = new Set([...NAME_FIRST, ...NAME_SECOND].map((w) => w.toLowerCase()));
  for (const w of never) expect(all.has(w), w).toBe(false);
  for (const a of NAME_FIRST) for (const b of NAME_SECOND) {
    const longest = `${a} ${b} 9999`;
    expect(cleanNickname(longest), longest).toBe(longest);
    expect(reservedNickname(longest)).toBe(false);
  }
});

test('a made-up name is two words from the list and a number, drawn by chance (nothing of the person goes in)', () => {
  expect(makeDefaultName.length).toBeLessThanOrEqual(1);   // it takes no email and no name: only (for tests) the dice
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const n = makeDefaultName();
    const m = DEFAULT_NAME.exec(n);
    expect(m, n).not.toBeNull();
    expect(NAME_FIRST).toContain(m![1]);
    expect(NAME_SECOND).toContain(m![2]);
    expect(Number(m![3])).toBeGreaterThanOrEqual(10);
    expect(Number(m![3])).toBeLessThanOrEqual(99);
    seen.add(n);
  }
  expect(seen.size).toBeGreaterThan(150);
  expect(makeDefaultName(() => 0)).toBe(`${NAME_FIRST[0]} ${NAME_SECOND[0]} 10`);
});

test('one tap shares with no nickname asked: the account gets a default name, the page shows it, and it stays', async () => {
  const a = await app();
  const who = await ensureUser(kit().db, 'jane.doe@example.com', 'Jane Doe');
  await kit().store.create(who.id, 'Night drive', 's("bd*4")');
  await kit().store.create(who.id, 'Second', 'note("c")');
  const as = { 'x-test-user': 'jane.doe@example.com' };
  expect((await (await a.request('/api/projects/night-drive/share', json('GET', undefined, as))).json()).nickname).toBeNull();   // looking gives no name

  const res = await a.request('/api/projects/night-drive/share', json('POST', {}, as));
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.share).toMatchObject({ shared: true, upToDate: true });
  expect(body.nickname).toMatch(DEFAULT_NAME);
  // never from the email or the real name
  for (const part of ['jane', 'doe', 'example']) expect(body.nickname.toLowerCase()).not.toContain(part);
  expect((await publicShare(kit().db, body.share.id))!.maker).toBe(body.nickname);

  // stable: the same name on the next share, on another track, and after Stop sharing; the same link too
  const again = await (await a.request('/api/projects/night-drive/share', json('POST', {}, as))).json();
  expect(again).toMatchObject({ nickname: body.nickname, share: { id: body.share.id } });
  expect((await (await a.request('/api/projects/second/share', json('POST', {}, as))).json()).nickname).toBe(body.nickname);
  await a.request('/api/projects/night-drive/share', json('DELETE', undefined, as));
  expect(await publicShare(kit().db, body.share.id)).toBeNull();
  expect(await (await a.request('/api/projects/night-drive/share', json('POST', {}, as))).json()).toMatchObject({ nickname: body.nickname, share: { id: body.share.id, shared: true } });
  expect((await (await a.request('/api/projects/night-drive/share', json('GET', undefined, as))).json()).nickname).toBe(body.nickname);
});

test('an account that has a nickname keeps it; "Change the name" still follows the uniqueness rule', async () => {
  const a = await app();
  await setNickname(kit().db, kit().owner.id, 'Night Owl');
  await kit().store.create(kit().owner.id, 'Song', 'note("c")');
  expect((await (await a.request('/api/projects/song/share', json('POST', {}))).json()).nickname).toBe('Night Owl');
  expect(await nicknameOf(kit().db, kit().owner.id)).toBe('Night Owl');

  const other = await ensureUser(kit().db, 'other@example.com');
  await kit().store.create(other.id, 'Theirs', 'note("e")');
  const as = { 'x-test-user': 'other@example.com' };
  const given = (await (await a.request('/api/projects/theirs/share', json('POST', {}, as))).json()).nickname as string;
  expect(given).toMatch(DEFAULT_NAME);
  const taken = await a.request('/api/account/nickname', json('PUT', { nickname: 'night owl' }, as));
  expect(taken.status).toBe(409);
  expect((await taken.json()).code).toBe('nickname_taken');
  expect(await nicknameOf(kit().db, other.id)).toBe(given);
  // and nobody can take a default name that an account has
  expect((await a.request('/api/account/nickname', json('PUT', { nickname: given.toUpperCase() }))).status).toBe(409);
  expect((await (await a.request('/api/account/nickname', json('PUT', { nickname: 'Fresh Name' }, as))).json()).nickname).toBe('Fresh Name');
});

test('a share that is refused gives no name (a taken-down track), and an old phone page (noNickname) still shares with none', async () => {
  const a = await app();
  await kit().store.create(kit().owner.id, 'Down', 'note("rude")');
  await kit().store.create(kit().owner.id, 'Fine', 'note("fine")');
  const first = await shareProject(kit().db, kit().owner.id, 'down', { noNickname: true, now: NOW });
  await kit().db.query('update shares set taken_down_at = now() where id = $1', [first.id]);
  const refused = await a.request('/api/projects/down/share', json('POST', {}));
  expect(refused.status).toBe(403);
  expect(await nicknameOf(kit().db, kit().owner.id)).toBeNull();
  const old = await (await a.request('/api/projects/fine/share', json('POST', { noNickname: true }))).json();
  expect(old.share.shared).toBe(true);
  expect(old.nickname).toBeNull();
  expect((await publicShare(kit().db, old.share.id))!.maker).toBeNull();
});

test('the agent API\'s rule stays: shareProject by itself still asks for a nickname', async () => {
  await kit().store.create(kit().owner.id, 'Song', 'note("c")');
  await expect(shareProject(kit().db, kit().owner.id, 'song', { now: NOW })).rejects.toMatchObject({ status: 409, code: 'nickname_required' });
});

test('two first shares at the same moment (two tabs, two tracks): one name for the account, both tracks shared', async () => {
  await kit().store.create(kit().owner.id, 'One', 'note("c")');
  await kit().store.create(kit().owner.id, 'Two', 'note("e")');
  const a = await app();
  const [x, y, z] = await Promise.all([
    a.request('/api/projects/one/share', json('POST', {})),
    a.request('/api/projects/two/share', json('POST', {})),
    a.request('/api/projects/one/share', json('POST', {})),
  ]);
  const bodies = await Promise.all([x, y, z].map((r) => r.json()));
  expect([x.status, y.status, z.status]).toEqual([200, 200, 200]);
  expect(bodies[0].nickname).toMatch(DEFAULT_NAME);
  expect(new Set(bodies.map((b) => b.nickname)).size).toBe(1);
  expect(bodies[0].share.id).toBe(bodies[2].share.id);
  expect(await nicknameOf(kit().db, kit().owner.id)).toBe(bodies[0].nickname);
  expect((await kit().db.query('select count(*)::int as n from shares where owner_id = $1', [kit().owner.id])).rows[0].n).toBe(2);
});

test('many accounts at the same moment, and a list with one name left: every account gets its own name', async () => {
  // the dice always land on the same name: the second account must not get the first one's
  const fixed = () => 0;
  const one = await ensureUser(kit().db, 'one@example.com');
  const two = await ensureUser(kit().db, 'two@example.com');
  const first = await giveDefaultName(kit().db, one.id, fixed);
  expect(first).toBe(`${NAME_FIRST[0]} ${NAME_SECOND[0]} 10`);
  const second = await giveDefaultName(kit().db, two.id, fixed);
  expect(second).not.toBe(first);
  expect(cleanNickname(second)).toBe(second);
  expect(await giveDefaultName(kit().db, one.id, fixed)).toBe(first);   // asked again: the name it has

  const ids = await Promise.all(Array.from({ length: 12 }, (_, i) => ensureUser(kit().db, `race${i}@example.com`).then((u) => u.id)));
  const names = await Promise.all(ids.map((id) => giveDefaultName(kit().db, id, fixed)));
  expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(12);
  const stored = await kit().db.query<{ n: number }>('select count(distinct lower(nickname))::int as n from users where nickname is not null');
  expect(stored.rows[0].n).toBe(14);
});

test('the Share state says when a track cannot be shared: taken down, or a copy of code that was', async () => {
  const a = await app();
  await kit().store.create(kit().owner.id, 'Fine', 'note("fine")');
  await kit().store.create(kit().owner.id, 'Down', 'note("rude")');
  const state = async (slug: string) => (await a.request(`/api/projects/${slug}/share`, json('GET'))).json();
  expect(await state('fine')).toMatchObject({ share: null, blocked: false });
  const down = await shareProject(kit().db, kit().owner.id, 'down', { defaultName: true, now: NOW });
  expect(await state('down')).toMatchObject({ share: { shared: true }, blocked: false });
  await kit().db.query('update shares set taken_down_at = now() where id = $1', [down.id]);
  expect(await state('down')).toMatchObject({ share: { takenDown: true }, blocked: true });
  // a duplicate was never shared, but its code was taken down: the share would be refused, and the state says so
  const copy = await kit().store.duplicate(kit().owner.id, 'down');
  expect(await state(copy.id)).toMatchObject({ share: null, blocked: true });
  expect((await a.request(`/api/projects/${copy.id}/share`, json('POST', {}))).status).toBe(403);
  expect(await state('fine')).toMatchObject({ blocked: false });
});
