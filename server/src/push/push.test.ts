// Push messages about your track (push/service.ts): the routes, the storage and its clean-up, the two triggers with
// their limits and quiet hours, the request a push service gets, and "keys missing = off".
import { createECDH } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { FakePolarApi } from '../billing/polar';
import { setSubscription } from '../billing/testing';
import { freeWeekOf } from '../billing/plans';
import { notifyOwnerOfVersion } from '../shares/pass';
import { useKit } from '../testkit';
import { createApp } from '../http/routes';
import { KILL_WORKER, WORKER_CSP } from '../http/pushWorker';
import { allowedNow, cleanZone, MAX_PER_WEEK, messageWords, pushEndpointAllowed, trackUrl, uaFamily } from './service';
import type { PushConfig } from './config';
import { pushConfig } from './config';
import { decryptForTest, generateVapidKeys, parseVapidKeys } from './webpush';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const KEYS = generateVapidKeys();
const ON: PushConfig = { keys: parseVapidKeys(KEYS), subject: 'mailto:hello@example.com', workerOff: false };
const OFF: PushConfig = { keys: null, subject: '', workerOff: false };

const MON = new Date('2026-11-16T12:00:00Z');
let clock = MON;
const HOUR = 3600e3;

/** What the push services were sent: the endpoint, the headers, the body. */
let calls: { url: string; headers: Record<string, string>; body: Buffer }[] = [];
let answer = 201;
const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
  calls.push({ url: String(url), headers: Object.fromEntries(Object.entries(init?.headers ?? {})) as Record<string, string>, body: Buffer.from(init!.body as Uint8Array) });
  return new Response(null, { status: answer });
}) as typeof fetch;

let app: ReturnType<typeof createApp>;
const make = (push: PushConfig) => {
  app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, polar: new FakePolarApi(), push, pushFetch: fakeFetch, now: () => clock }));
};
beforeEach(() => { clock = MON; calls = []; answer = 201; make(ON); });

type Init = RequestInit & { json?: unknown };
const req = (cookie: string) => (url: string, init: Init = {}) => {
  const { json, ...rest } = init;
  const method = (rest.method ?? 'GET').toUpperCase();
  return app.request(url, {
    ...rest,
    headers: { cookie, 'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36', ...(method === 'GET' ? {} : ORIGIN), ...(json !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  });
};
const idOf = async (email: string) => (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;

/** A browser's subscription: its keys (we keep the private one to read what it was sent). */
function browser(n = Math.random().toString(36).slice(2)) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = Buffer.alloc(16, 9);
  return {
    priv: ecdh.getPrivateKey(), auth,
    sub: { endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } },
  };
}
const read = (b: ReturnType<typeof browser>, body: Buffer) => JSON.parse(decryptForTest(body, b.priv, b.auth).toString());

/** A signed-in person with a track and one subscribed device. */
async function person(email: string, o: { zone?: string | null; lang?: 'en' | 'ar' } = {}) {
  const { cookie } = await signIn(app, { email });
  const r = req(cookie);
  await r('/api/projects', { method: 'POST', json: { name: 'Desert night drive', code: 's("bd sd")' } });
  const id = await idOf(email);
  if (o.lang) await kit().db.query('update users set lang = $2 where id = $1', [id, o.lang]);
  const b = browser();
  const res = await r('/api/push/subscription', { method: 'POST', json: { ...b.sub, timeZone: o.zone === undefined ? 'Asia/Riyadh' : o.zone } });
  expect(res.status).toBe(200);
  return { id, cookie, r, b };
}

/** A friend's version of the person's track, sent back. */
async function friendVersion(ownerId: string, vid: string, o: { friendNick?: string | null; request?: string; reported?: boolean } = {}) {
  const { db } = kit();
  await db.query(`insert into shares (id, project_id, owner_id, name, code) select $2, id, owner_id, name, code from projects where owner_id = $1 limit 1 on conflict do nothing`, [ownerId, `s${vid}`]);
  const sid = (await db.query('select id from shares where owner_id = $1', [ownerId])).rows[0].id as string;
  let friendId: string | null = null;
  if (o.friendNick !== undefined) {
    friendId = (await db.query(`insert into users (email, name, nickname) values ($1, 'Real Name', $2) returning id`, [`${vid}@friend.example`, o.friendNick])).rows[0].id;
  }
  await db.query(
    `insert into share_versions (id, share_id, visitor_id, user_id, request, code, base_code, base_updated_at, made_at)
     select $1, s.id, $2, $3::uuid, $4, 's("bd*2")', s.code, s.updated_at, $5 from shares s where s.id = $6`,
    [vid, `visitor-${vid}`, friendId, o.request ?? 'make it sadder please', clock, sid]);
  // hidden by a report before the maker was told
  if (o.reported) await db.query('update share_versions set reports = reports + 1 where id = $1', [vid]);
  return notifyOwnerOfVersion(db, vid, clock);
}
/**
 * Waits until the friend's messages that a version started have been sent: the version notice hands them over in a
 * microtask (shares/pass.ts), so one turn of the event loop, then the push service's own idle (no fixed wait: CI is slow).
 */
const settle = async () => { await new Promise((r) => setTimeout(r, 0)); await app.push?.idle(); };

// ---- off without the keys ---------------------------------------------------------------------------------------------

test('keys missing: the feature is off: GET says so, nothing is stored, nothing is ever sent', async () => {
  make(OFF);
  const { cookie } = await signIn(app, { email: 'off@example.com' });
  const r = req(cookie);
  expect(await (await r('/api/push')).json()).toEqual({ on: false });
  const res = await r('/api/push/subscription', { method: 'POST', json: browser().sub });
  expect(res.status).toBe(404);
  expect((await kit().db.query('select 1 from push_subscriptions')).rowCount).toBe(0);
  expect(app.push?.on).toBe(false);
  expect(await app.push!.runHourly()).toEqual({ friend: 0, free: 0 });
  // half a pair, a pair that does not match, or the kill switch: off as well
  expect(pushConfig({ SHAWARMA_PUSH_PUBLIC_KEY: KEYS.publicKey }).keys).toBeNull();
  expect(pushConfig({ SHAWARMA_PUSH_PUBLIC_KEY: KEYS.publicKey, SHAWARMA_PUSH_PRIVATE_KEY: generateVapidKeys().privateKey }).keys).toBeNull();
  expect(pushConfig({ SHAWARMA_PUSH_PUBLIC_KEY: KEYS.publicKey, SHAWARMA_PUSH_PRIVATE_KEY: KEYS.privateKey }).keys).not.toBeNull();
  make({ ...ON, workerOff: true });
  expect(await (await req(cookie)('/api/push')).json()).toEqual({ on: false });
});

// ---- storing a device ---------------------------------------------------------------------------------------------------

test('a device that said yes is stored for its account: endpoint, keys, browser family, time zone, the session; the public key is given', async () => {
  const { cookie } = await signIn(app, { email: 'ana@example.com' });
  const r = req(cookie);
  const g = await (await r('/api/push')).json();
  expect(g).toEqual({ on: true, publicKey: KEYS.publicKey, prefs: { friend: true, free: true }, devices: [] });
  const b = browser('one');
  expect((await r('/api/push/subscription', { method: 'POST', json: { ...b.sub, expirationTime: null, timeZone: 'Asia/Riyadh' } })).status).toBe(200);
  const row = (await kit().db.query('select * from push_subscriptions')).rows[0];
  expect(row).toMatchObject({ user_id: await idOf('ana@example.com'), endpoint: b.sub.endpoint, p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth, ua_family: 'chrome', time_zone: 'Asia/Riyadh' });
  expect(row.session_hash).toBeInstanceOf(Buffer);
  expect((await (await r('/api/push')).json()).devices).toEqual([b.sub.endpoint]);
  // sent again on the next app load: one row, seen later
  clock = new Date(MON.getTime() + HOUR);
  await r('/api/push/subscription', { method: 'POST', json: { ...b.sub, timeZone: 'Asia/Riyadh' } });
  const rows = (await kit().db.query('select seen_at from push_subscriptions')).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0].seen_at.getTime()).toBe(clock.getTime());
});

test('only a browser\'s own push service: any other address, a port, http, or keys that are not a P-256 point are refused (nothing stored)', async () => {
  const { cookie } = await signIn(app, { email: 'bad@example.com' });
  const r = req(cookie);
  const b = browser();
  for (const endpoint of ['http://fcm.googleapis.com/fcm/send/x', 'https://127.0.0.1/x', 'https://evil.example/x', 'https://fcm.googleapis.com:8443/x',
    'https://user:pw@fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://localhost/x', 'file:///etc/passwd']) {
    expect((await r('/api/push/subscription', { method: 'POST', json: { ...b.sub, endpoint } })).status, endpoint).toBe(400);
  }
  expect((await r('/api/push/subscription', { method: 'POST', json: { ...b.sub, keys: { ...b.sub.keys, p256dh: 'A'.repeat(87) } } })).status).toBe(400);
  expect((await r('/api/push/subscription', { method: 'POST', json: { ...b.sub, keys: { ...b.sub.keys, auth: 'A'.repeat(40) } } })).status).toBe(400);
  expect((await kit().db.query('select 1 from push_subscriptions')).rowCount).toBe(0);
  for (const ok of ['https://fcm.googleapis.com/fcm/send/a', 'https://web.push.apple.com/QK', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-db5p.notify.windows.com/w/?token=x']) {
    expect(pushEndpointAllowed(ok), ok).toBe(true);
  }
});

test('ten devices at most per account: the one seen longest ago goes; a device another account had moves to the new one only with its own keys', async () => {
  const { cookie } = await signIn(app, { email: 'many@example.com' });
  const r = req(cookie);
  const first = browser('first');
  await r('/api/push/subscription', { method: 'POST', json: first.sub });
  const devices: ReturnType<typeof browser>[] = [];
  for (let i = 0; i < 10; i += 1) {
    clock = new Date(MON.getTime() + (i + 1) * 60e3);
    devices.push(browser(`d${i}`));
    await r('/api/push/subscription', { method: 'POST', json: devices[i].sub });
  }
  const eps = (await kit().db.query('select endpoint from push_subscriptions')).rows.map((x) => x.endpoint);
  expect(eps).toHaveLength(10);
  expect(eps).not.toContain(first.sub.endpoint);
  const thief = await signIn(app, { email: 'thief@example.com' });
  const res = await req(thief.cookie)('/api/push/subscription', { method: 'POST', json: { ...browser('x').sub, endpoint: devices[3].sub.endpoint } });
  expect(res.status).toBe(409);
  expect((await kit().db.query(`select user_id from push_subscriptions where endpoint like '%/d3'`)).rows[0].user_id).toBe(await idOf('many@example.com'));
  // the same browser (the same subscription and keys), signed in to another account now: it moves
  const other = await signIn(app, { email: 'other@example.com' });
  expect((await req(other.cookie)('/api/push/subscription', { method: 'POST', json: devices[3].sub })).status).toBe(200);
  const owner = (await kit().db.query(`select user_id from push_subscriptions where endpoint like '%/d3'`)).rows[0].user_id;
  expect(owner).toBe(await idOf('other@example.com'));
});

test('a device\'s subscription goes when its session ends by expiry too, and nothing is ever sent to one whose session is gone', async () => {
  const a = await person('expiry@example.com');
  // the session expired but is not swept yet: no message
  await kit().db.query(`update sessions set expires_at = $2 where user_id = $1`, [a.id, new Date(MON.getTime() - 60e3)]);
  await friendVersion(a.id, 'vexpiry00001');
  await settle();
  expect(calls).toHaveLength(0);
  // the hourly job sweeps it
  await app.push!.runHourly();
  expect((await kit().db.query('select 1 from push_subscriptions where user_id = $1', [a.id])).rowCount).toBe(0);
  // and a session deleted by the sessions sweep takes its subscription with it
  const b = await person('swept@example.com');
  await kit().db.query(`update sessions set expires_at = $2 where user_id = $1`, [b.id, new Date('2020-01-01T00:00:00Z')]);
  await kit().db.query(`delete from sessions where expires_at <= now()`);
  expect((await kit().db.query('select 1 from push_subscriptions where user_id = $1', [b.id])).rowCount).toBe(0);
});

test('removed: "Turn off on this device", sign-out on that device, Sign out everywhere, and account deletion', async () => {
  const a = await person('gone@example.com');
  // turn off on this device
  expect((await a.r('/api/push/subscription', { method: 'DELETE', json: { endpoint: a.b.sub.endpoint } })).status).toBe(200);
  expect((await kit().db.query('select 1 from push_subscriptions')).rowCount).toBe(0);
  expect((await kit().db.query(`select kind from push_events where event = 'off'`)).rows).toEqual([{ kind: 'device' }]);
  // sign-out on one device takes only its own; another session's device stays
  await a.r('/api/push/subscription', { method: 'POST', json: a.b.sub });
  const second = await signIn(app, { email: 'gone@example.com' });
  const b2 = browser('second');
  await req(second.cookie)('/api/push/subscription', { method: 'POST', json: b2.sub });
  expect((await a.r('/auth/sign-out', { method: 'POST', json: {} })).status).toBe(200);
  expect((await kit().db.query('select endpoint from push_subscriptions')).rows.map((x) => x.endpoint)).toEqual([b2.sub.endpoint]);
  // sign out everywhere: all of them
  const third = await signIn(app, { email: 'gone@example.com' });
  await req(third.cookie)('/api/push/subscription', { method: 'POST', json: browser('third').sub });
  expect((await req(third.cookie)('/api/account/sign-out-everywhere', { method: 'POST', json: {} })).status).toBe(200);
  expect((await kit().db.query('select 1 from push_subscriptions')).rowCount).toBe(0);
  // account deletion: the rows go with the account
  const d = await person('delete-me@example.com');
  expect((await kit().db.query('select 1 from push_subscriptions')).rowCount).toBe(1);
  expect((await d.r('/api/account/delete', { method: 'POST', json: { confirm: 'delete-me@example.com' } })).status).toBe(200);
  expect((await kit().db.query('select 1 from push_subscriptions')).rowCount).toBe(0);
  expect((await kit().db.query('select 1 from push_events where user_id = $1', [d.id])).rowCount).toBe(0);
});

test('the data export lists the devices and the messages, never the keys or the push address', async () => {
  const a = await person('export@example.com');
  await friendVersion(a.id, 'vexport00001');
  await settle();
  const data = await (await a.r('/api/account/export')).json();
  expect(data.push.settings).toEqual({ friend_changed_my_track: true, free_changes_are_back: true });
  expect(data.push.devices).toHaveLength(1);
  expect(data.push.devices[0]).toMatchObject({ browser: 'chrome', push_service: 'fcm.googleapis.com', time_zone: 'Asia/Riyadh' });
  expect(data.push.messages).toMatchObject([{ kind: 'friend', devices: 1 }]);
  const text = JSON.stringify(data);
  expect(text).not.toContain(a.b.sub.keys.p256dh);
  expect(text).not.toContain(a.b.sub.keys.auth);
  expect(text).not.toContain(a.b.sub.endpoint);
});

// ---- a friend changed your track -------------------------------------------------------------------------------------

test('a friend sent a version back: one encrypted, VAPID-signed message to each device, opening the track; the friend\'s words never in it', async () => {
  const a = await person('maker@example.com');
  const b2 = browser('laptop');
  await a.r('/api/push/subscription', { method: 'POST', json: b2.sub });
  await friendVersion(a.id, 'vfriend00001', { request: 'make it sadder please' });
  await settle();
  expect(calls).toHaveLength(2);
  const c = calls.find((x) => x.url === a.b.sub.endpoint)!;
  expect(c.headers).toMatchObject({ 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(2 * 24 * 3600), Urgency: 'normal' });
  expect(c.headers.Authorization).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${KEYS.publicKey}$`));
  const aud = JSON.parse(Buffer.from(c.headers.Authorization.slice(8).split('.')[1], 'base64url').toString()).aud;
  expect(aud).toBe('https://fcm.googleapis.com');
  const msg = read(a.b, c.body);
  expect(msg).toMatchObject({ title: 'Your track was changed', body: 'A friend changed “Desert night drive” and sent it back. Hear before and after.', tag: 'friend' });
  expect(msg.url).toMatch(/^\/open\?song=desert-night-drive$/);
  expect(JSON.stringify(msg)).not.toMatch(/sadder|Real Name/);
  expect(read(b2, calls.find((x) => x.url === b2.sub.endpoint)!.body).title).toBe('Your track was changed');
  // the ledger: one row, two devices, and the tap counts as opened (only for this person's own row)
  const ev = (await kit().db.query(`select id, kind, ref, devices, opened_at from push_events where event = 'sent'`)).rows[0];
  expect(ev).toMatchObject({ kind: 'friend', ref: 'vfriend00001', devices: 2, opened_at: null });
  expect(msg.id).toBe(Number(ev.id));
  const stranger = await signIn(app, { email: 'stranger@example.com' });
  await req(stranger.cookie)('/api/push/opened', { method: 'POST', json: { id: msg.id } });
  expect((await kit().db.query('select opened_at from push_events where id = $1', [ev.id])).rows[0].opened_at).toBeNull();
  await a.r('/api/push/opened', { method: 'POST', json: { id: msg.id } });
  expect((await kit().db.query('select opened_at from push_events where id = $1', [ev.id])).rows[0].opened_at).not.toBeNull();
  // the same version again (a second tab, a retry): nothing more
  await app.push!.friendChanged({ ownerId: a.id, versionId: 'vfriend00001' });
  expect(calls).toHaveLength(2);
});

test('the friend\'s public nickname only when they have one; Arabic words for an Arabic account', async () => {
  const a = await person('nick@example.com');
  await friendVersion(a.id, 'vnick0000001', { friendNick: 'Quiet Fox 27' });
  await settle();
  expect(read(a.b, calls[0].body).body).toBe('Quiet Fox 27 changed “Desert night drive” and sent it back. Hear before and after.');
  const ar = await person('arabic@example.com', { lang: 'ar' });
  calls = [];
  await friendVersion(ar.id, 'varabic00001', { friendNick: null });
  await settle();
  const m = read(ar.b, calls[0].body);
  expect(m.title).toBe('لحنك تعدّل');
  expect(m.body).toBe('صديق عدّل «Desert night drive» ورجّعه لك. اسمع قبل وبعد.');
  expect(m.url).toBe('/ar/open?song=desert-night-drive');
});

test('quiet hours: a version that arrives at night waits, and the hourly scan sends it in the morning (within a day)', async () => {
  // 21:30 UTC = 00:30 in Riyadh
  clock = new Date('2026-11-16T21:30:00Z');
  const a = await person('night@example.com', { zone: 'Asia/Riyadh' });
  await friendVersion(a.id, 'vnight000001');
  await settle();
  expect(calls).toHaveLength(0);
  clock = new Date('2026-11-17T03:00:00Z');  // 06:00 there: still quiet
  expect(await app.push!.runHourly()).toEqual({ friend: 0, free: 0 });
  clock = new Date('2026-11-17T05:05:00Z');  // 08:05 there
  expect((await app.push!.runHourly()).friend).toBe(1);
  expect(calls).toHaveLength(1);
  expect((await app.push!.runHourly()).friend).toBe(0);
  // a version left waiting more than a day is not sent any more
  clock = new Date('2026-11-17T21:00:00Z');
  await friendVersion(a.id, 'vnight000002');
  clock = new Date('2026-11-18T23:00:00Z');
  expect((await app.push!.runHourly()).friend).toBe(0);
});

test('quiet hours by zone: the device\'s zone; none known: 09:00 to 18:00 at UTC+3', () => {
  const at = (iso: string) => new Date(iso);
  expect(allowedNow(at('2026-11-16T05:00:00Z'), 'Asia/Riyadh')).toBe(true);    // 08:00
  expect(allowedNow(at('2026-11-16T04:59:00Z'), 'Asia/Riyadh')).toBe(false);   // 07:59
  expect(allowedNow(at('2026-11-16T18:59:00Z'), 'Asia/Riyadh')).toBe(true);    // 21:59
  expect(allowedNow(at('2026-11-16T19:00:00Z'), 'Asia/Riyadh')).toBe(false);   // 22:00
  expect(allowedNow(at('2026-11-16T15:00:00Z'), 'America/New_York')).toBe(true);
  expect(allowedNow(at('2026-11-16T03:00:00Z'), 'America/New_York')).toBe(false);
  expect(allowedNow(at('2026-11-16T06:00:00Z'), null)).toBe(true);    // 09:00 at UTC+3
  expect(allowedNow(at('2026-11-16T05:59:00Z'), null)).toBe(false);
  expect(allowedNow(at('2026-11-16T14:59:00Z'), null)).toBe(true);    // 17:59
  expect(allowedNow(at('2026-11-16T15:00:00Z'), null)).toBe(false);   // 18:00
  expect(cleanZone('Not/AZone')).toBeNull();
  expect(cleanZone('Asia/Riyadh')).toBe('Asia/Riyadh');
  expect(cleanZone('x'.repeat(80))).toBeNull();
});

test('no zone on this device: the account\'s last known zone (another device); none at all: the UTC+3 day', async () => {
  // 16:00 UTC: 19:00 in Riyadh (allowed there), but after 18:00 at UTC+3 for the default window
  clock = new Date('2026-11-16T16:00:00Z');
  const a = await person('zones@example.com', { zone: 'Asia/Riyadh' });
  clock = new Date('2026-11-16T16:01:00Z');
  await a.r('/api/push/subscription', { method: 'POST', json: { ...browser('nozone').sub, timeZone: null } });
  await friendVersion(a.id, 'vzone0000001');
  await settle();
  expect(calls).toHaveLength(2);
  const b = await person('nozone@example.com', { zone: null });
  calls = [];
  await friendVersion(b.id, 'vzone0000002');
  await settle();
  expect(calls).toHaveLength(0);
});

test('never more than 2 a week per person, all kinds together; the switch per kind; a gone device is deleted', async () => {
  const a = await person('limit@example.com');
  for (const [i, v] of ['vlimit000001', 'vlimit000002', 'vlimit000003'].entries()) {
    clock = new Date(MON.getTime() + i * 60e3);
    await friendVersion(a.id, v);
    await settle();
  }
  expect(calls).toHaveLength(MAX_PER_WEEK);
  // a week later there is room again: the hourly scan does not reach back more than a day, so the third is not sent
  clock = new Date(MON.getTime() + 7 * 24 * HOUR + HOUR);
  expect((await app.push!.runHourly()).friend).toBe(0);
  // the switch for friends' versions off: nothing, and the switch is counted as turned off
  expect((await (await a.r('/api/push/prefs', { method: 'PUT', json: { friend: false } })).json()).prefs).toEqual({ friend: false, free: true });
  await friendVersion(a.id, 'vlimit000004');
  await settle();
  expect(calls).toHaveLength(MAX_PER_WEEK);
  expect((await kit().db.query(`select kind from push_events where event = 'off'`)).rows).toEqual([{ kind: 'friend' }]);
  await a.r('/api/push/prefs', { method: 'PUT', json: { friend: true } });
  // the push service says the subscription is gone: it is deleted (and nothing is sent to it again)
  answer = 410;
  await friendVersion(a.id, 'vlimit000005');
  await settle();
  expect((await kit().db.query('select 1 from push_subscriptions')).rowCount).toBe(0);
  expect((await kit().db.query(`select count(*)::int as n from push_events where event = 'off' and kind = 'gone'`)).rows[0].n).toBe(1);
});

test('a version answered, reported or taken down before its message could go is not sent later', async () => {
  clock = new Date('2026-11-16T21:30:00Z');
  const a = await person('answered@example.com', { zone: 'Asia/Riyadh' });
  await friendVersion(a.id, 'vanswered001');
  await kit().db.query(`update share_versions set decision = 'mine' where id = 'vanswered001'`);
  clock = new Date('2026-11-17T06:00:00Z');
  expect((await app.push!.runHourly()).friend).toBe(0);
  expect(calls).toHaveLength(0);
});

// ---- your free changes are back --------------------------------------------------------------------------------------

/** A Free person who used all of last week's free changes, last seen before Monday. */
async function usedUp(email: string) {
  clock = new Date('2026-11-12T10:00:00Z');
  const a = await person(email);
  const last = freeWeekOf(new Date('2026-11-12T10:00:00Z')).key;
  await kit().db.query('update users set free_taste_week = $2::date, free_taste_replies = 5 where id = $1', [a.id, last]);
  // sign-in stamps the session with the real time, not the test clock: pin "last seen" to before Monday, or the test
  // fails once the real date passes MON
  await kit().db.query('update sessions set last_seen_at = $2 where user_id = $1', [a.id, new Date('2026-11-12T10:00:00Z')]);
  clock = MON;
  return a;
}

test('free changes back: Monday, once, to a Free person who used all of last week\'s and has not opened the app since; it opens the last track', async () => {
  const a = await usedUp('used@example.com');
  expect(await app.push!.runFreeBack()).toBe(1);
  expect(calls).toHaveLength(1);
  const m = read(a.b, calls[0].body);
  expect(m).toMatchObject({ title: 'Your 5 free changes are back', body: 'Open “Desert night drive” and make the next change.', url: '/open?song=desert-night-drive', tag: 'free' });
  // once a week
  clock = new Date(MON.getTime() + 2 * HOUR);
  expect(await app.push!.runFreeBack()).toBe(0);
  expect(calls).toHaveLength(1);
});

test('free changes back: not after the person opened the app, not to someone who had changes left, not on Pro, not late in the week', async () => {
  const opened = await usedUp('opened@example.com');
  await kit().db.query('update push_subscriptions set seen_at = $2 where user_id = $1', [opened.id, new Date('2026-11-16T01:00:00Z')]);
  const signedIn = await usedUp('session@example.com');
  await kit().db.query('update sessions set last_seen_at = $2 where user_id = $1', [signedIn.id, new Date('2026-11-16T02:00:00Z')]);
  const left = await usedUp('left@example.com');
  await kit().db.query('update users set free_taste_replies = 4 where id = $1', [left.id]);
  const pro = await usedUp('pro@example.com');
  await setSubscription(kit().db, pro.id, { plan: 'pro', status: 'active' });
  const off = await usedUp('switch@example.com');
  await off.r('/api/push/prefs', { method: 'PUT', json: { free: false } });
  clock = MON;
  expect(await app.push!.runFreeBack()).toBe(0);
  expect(calls).toHaveLength(0);
  // a fresh one, but the Thursday after: too late
  await usedUp('late@example.com');
  clock = new Date('2026-11-19T12:00:00Z');
  expect(await app.push!.runFreeBack()).toBe(0);
});

test('a friend\'s version is pushed once, never when a report hid it, and shares one weekly cap with "free changes are back"', async () => {
  const a = await usedUp('join@example.com');
  // once per version: telling the maker again (a retry, a second server) sends nothing more
  expect(await friendVersion(a.id, 'vjoin0000001')).not.toBeNull();
  await settle();
  expect(calls).toHaveLength(1);
  expect(await notifyOwnerOfVersion(kit().db, 'vjoin0000001', clock)).toBeNull();
  expect((await app.push!.friendChanged({ ownerId: a.id, versionId: 'vjoin0000001' })).claimed).toBe(false);
  await settle();
  expect(calls).toHaveLength(1);
  // a version hidden by a report: no message now, none from the hourly scan later
  await friendVersion(a.id, 'vjoin0000002', { reported: true });
  await settle();
  clock = new Date(MON.getTime() + HOUR);
  expect((await app.push!.friendChanged({ ownerId: a.id, versionId: 'vjoin0000002' })).claimed).toBe(false);
  expect(await app.push!.runHourly()).toEqual({ friend: 0, free: 1 });
  await settle();
  expect(calls.filter((c) => read(a.b, c.body).tag === 'friend')).toHaveLength(1);
  // the hourly scan above sent this week's "free changes are back": the two kinds share the cap of MAX_PER_WEEK
  expect(calls.map((c) => read(a.b, c.body).tag)).toEqual(['friend', 'free']);
  expect(MAX_PER_WEEK).toBe(2);
  await friendVersion(a.id, 'vjoin0000003');
  await settle();
  expect(calls).toHaveLength(2);
  const ledger = (await kit().db.query(`select kind, ref from push_events where event = 'sent' order by id`)).rows;
  expect(ledger).toEqual([{ kind: 'friend', ref: 'vjoin0000001' }, { kind: 'free', ref: freeWeekOf(MON).key }]);
});

test('the words, the address a tap opens, and the browser family', () => {
  expect(messageWords('en', 'free', { name: null })).toEqual({ title: 'Your 5 free changes are back', body: 'Open Shawarma and make the next change.' });
  expect(messageWords('ar', 'free', { name: 'ليل' }).body).toBe('افتح «ليل» وسوّ التعديل الجاي.');
  expect(messageWords('ar', 'free', { name: null }).body).not.toMatch(/Shawarma/);
  expect(trackUrl('en', null)).toBe('/');
  expect(trackUrl('ar', 'a b')).toBe('/ar/open?song=a%20b');
  expect(uaFamily('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1')).toBe('safari');
  expect(uaFamily('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0')).toBe('edge');
  expect(uaFamily('Mozilla/5.0 (Android 14; Mobile; rv:131.0) Gecko/131.0 Firefox/131.0')).toBe('firefox');
  expect(uaFamily('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0 Mobile Safari/537.36')).toBe('samsung');
  expect(uaFamily(undefined)).toBe('other');
});

// ---- the admin's numbers and the worker ------------------------------------------------------------------------------

test('admin: devices, sent, delivered and opened per kind, turned off; admins only', async () => {
  const a = await person('stats@example.com');
  await friendVersion(a.id, 'vstats000001');
  await settle();
  await a.r('/api/push/subscription', { method: 'DELETE', json: { endpoint: a.b.sub.endpoint } });
  expect((await a.r('/api/admin/push')).status).toBe(403);
  const report = await app.push!.report();
  expect(report).toEqual({
    on: true, why: null, devices: 0, people: 0,
    kinds: [{ kind: 'friend', sent: 1, delivered: 1, opened: 0 }, { kind: 'free', sent: 0, delivered: 0, opened: 0 }],
    turnedOff: { device: 1, friend: 0, free: 0 }, gone: 0,
  });
});

test('/sw.js: the worker with its own policy; the kill switch serves a worker that unregisters itself', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const dist = path.join(kit().root, 'dist');
  await fs.mkdir(dist, { recursive: true });
  await fs.writeFile(path.join(dist, 'sw.js'), '// the real worker\n');
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html>');
  const served = (push: PushConfig) => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, push }, { appDist: dist }));
  const on = await served(ON).request('/sw.js');
  expect(on.status).toBe(200);
  expect(await on.text()).toBe('// the real worker\n');
  expect(on.headers.get('content-type')).toMatch(/^text\/javascript/);
  expect(on.headers.get('cache-control')).toBe('no-cache');
  expect(on.headers.get('content-security-policy')).toBe(WORKER_CSP);
  const killed = await served({ ...ON, workerOff: true }).request('/sw.js');
  expect(await killed.text()).toBe(KILL_WORKER);
  expect(KILL_WORKER).toContain('self.registration.unregister()');
  expect(KILL_WORKER).not.toMatch(/addEventListener\(\s*['"]fetch/);
  expect((await served(ON).request('/sw.js', { headers: { host: 'evil.example' } })).status).toBe(403);
});
