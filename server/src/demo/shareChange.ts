// "Change it and send it back": a friend who opens a shared track (/s/<id>) changes it once, with no account. The
// maker's track is never touched; the friend's version is stored beside the share (shares/versions.ts, migration
// 062) and has its own page, /s/<id>/v/<version id>.
//
//   GET  /api/shares/:id/change                      -> { state, version? }: what this visitor may do on the page
//                                                       (open, used, spent, own, off); sets the visitor cookie
//   POST /api/shares/:id/change { chip } or { change } -> { version } (made now), { version, used: true } (this visitor
//                                                       made theirs already: no model call), or { fallback: true, left }
//   GET  /api/shares/:id/versions/:vid               -> the version, for its page (404 when it or its share is not public)
//   POST /api/shares/:id/versions/:vid/precheck      -> the pre-flight check browsers without site isolation need
//   POST /api/shares/:id/versions/:vid/report        -> a report of the version (operator alert, as for a track)
//   POST /api/shares/:id/taps { taps }               -> { version }: "Send it back" by taps (mute, swap a sound, tempo), with
//                                                       NO model call and no cost ("Pass the track", shares/pass.ts)
//   POST /api/shares/:id/taps/precheck { taps }      -> the pre-flight check of the track with those taps, before it is sent
//
// These routes are registered by demo/tryRoutes.ts registerTry and run on ITS machinery (`TryKit`), the same one the
// home page's free change uses: the signed visitor cookie, the visitors' model and bounds, a `visitor` cost inside the
// visitors' daily budget with the turn's worst cost held while it is made, and the turn claimed in the database before
// the model is called. Nothing here calls the model on its own.
//
// Money. One change per visitor per shared track (share_versions' unique pair), CHANGE_TRIES model turns for it at most.
// A cookie is easy to throw away, so the limits that hold against a script are the others:
//  - per IP: the free-change turns of the day (CHANGE_PER_IP, the SAME counter as the home page's change: a shared
//    page gives an address no turn it did not have already);
//  - per shared track: SHARE_CHANGES_PER_DAY turns a day and SHARE_CHANGES_AT_ONCE at the same moment, so one popular
//    link cannot take the visitors' day (and the home page's box with it) or fill the maker's list;
//  - over everyone: the visitors' daily budget and the backstop (billing/spend.ts visitorRefusal).
// When any of them says no the answer is { fallback: true }: the page offers "Make your own" and the sign-up instead.
//
// Taps ("Pass the track"). The same ONE version per visitor per shared track: whichever is sent first, taps or words,
// is the visitor's version (the same row). A version by taps costs nothing and calls no model, so it takes nothing
// from the visitors' budget and nothing from the address's free-change turns. It has limits of its own, because each
// one is a line in the maker's chat: TAP_SENDS_PER_VISITOR, TAP_SENDS_PER_IP and TAP_SENDS_PER_SHARE a day. The browser
// sends taps, never code: the server makes the code from the shared track (shares/pass.ts tappedTrack) and stores it
// only when the check service says it plays.
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import { clientIp, hitRate, rateMessage, type RateRule } from '../auth/limits';
import { readSession, sessionToken } from '../auth/sessions';
import { visitorRefusal } from '../billing/spend';
import { CheckHangError, inspect } from '../check/client';
import { log } from '../log';
import type { AlertSender } from '../alerts';
import { rateLimitedAlert } from '../monitoring';
import { PRECHECK_ALL_RULE, PRECHECK_IP_RULE, publicShare, REPORT_IP_RULE, REPORT_ONCE_RULE, REPORT_REASON_MAX, SHARE_ID } from '../shares/shares';
import {
  addVersionCost, claimVersionTurn, cleanRequest, publicVersion, reportVersion, saveVersion, VERSION_ID, versionOf, type PublicVersion,
} from '../shares/versions';
import {
  notifyOwnerOfVersion, saveTapVersion, tappedTrack, TAP_PRECHECK_ALL_RULE, TAP_PRECHECK_IP_RULE, TAP_SENDS_PER_IP, TAP_SENDS_PER_SHARE, TAP_SENDS_PER_VISITOR,
} from '../shares/pass';
import type { TryDeps, TryKit } from './tryRoutes';

/** Model turns a day that one shared track's page may start, over all its visitors. */
export const SHARE_CHANGES_PER_DAY = 20;
/** Changes of one shared track being made at the same moment (each holds its worst cost against the visitors' day). */
export const SHARE_CHANGES_AT_ONCE = 2;

const SHARE_CHANGE_PREFACE = 'A friend of the person who made this track opened its public page on Shawarma, without an account, and asks for one change to it. '
  + 'Make that one change to the track below and keep everything else as it is, using only the built-in sounds. '
  + 'Make it in one go and keep your words to one short sentence.';

/** What the page may offer this visitor: the change box, their version, nothing more to try, the maker's own page, or changes off. */
export type ChangeState = 'open' | 'used' | 'spent' | 'own' | 'off';

const reportBody = z.object({ reason: z.string().max(REPORT_REASON_MAX) }).strict();

const versionPath = /^\/api\/shares\/[a-km-np-z2-9]{6,12}\/versions\/[a-z0-9]{12}(\/(precheck|report))?$/;
const changePath = /^\/api\/shares\/[a-km-np-z2-9]{6,12}\/change$/;
const tapsPath = /^\/api\/shares\/[a-km-np-z2-9]{6,12}\/taps(\/precheck)?$/;
const tapsBody = z.object({ taps: z.unknown() }).strict();
/** The routes of this file that need no sign-in (each limits itself by IP). */
export const isPublicShareChangeApi = (method: string, p: string): boolean => {
  if (changePath.test(p)) return method === 'GET' || method === 'POST';
  if (tapsPath.test(p)) return method === 'POST';
  const m = versionPath.exec(p);
  if (!m) return false;
  return m[1] ? method === 'POST' : method === 'GET';
};

export function registerShareChange(app: Hono<AppEnv>, deps: TryDeps, kit: TryKit, alert?: AlertSender): void {
  const { byIp, packs } = kit;
  const limitsOn = deps.limitsOn ?? true;
  const gone = (c: Context) => c.json({ error: 'This track isn\'t shared any more.', code: 'not_found' }, 404);
  /** The version as the page gets it; the words of the change only for the visitor who typed them. */
  const view = (v: PublicVersion, vid: string | null) => ({
    id: v.id, shareId: v.shareId, name: v.name, maker: v.maker, code: v.code, madeAt: v.madeAt,
    // made by taps: what was tapped (part ids, sound names of the fixed list, a tempo), for the page's words
    ...(v.taps ? { taps: v.taps } : {}),
    ...(vid !== null && vid === v.visitorId ? { mine: true, request: v.request, chip: v.chip && v.chip in kit.chips ? v.chip : null } : { mine: false }),
  });
  /** The signed-in person, when there is one (these routes need none). */
  const userOf = async (c: Context) => (await readSession(deps.db, sessionToken(c)))?.user.id ?? null;
  const ownerOf = async (shareId: string) => (await deps.db.query<{ owner_id: string }>('select owner_id from shares where id = $1', [shareId])).rows[0]?.owner_id ?? null;
  const shareDayRule: RateRule = { limit: SHARE_CHANGES_PER_DAY, windowSec: 24 * 3600 };
  const shareDayKey = (id: string) => `shareChange:${id}`;
  const giveBack = (key: string) => deps.db.query('update rate_limits set count = greatest(count - 1, 0) where key = $1 and window_start = $2',
    [key, new Date(Math.floor(deps.now().getTime() / 864e5) * 864e5)]).catch(() => {});
  // the changes being made now: one per visitor per track, and a few per track
  const changing = new Set<string>();
  const perShare = new Map<string, number>();
  const reportAlert = alert ? rateLimitedAlert(alert) : null;

  app.get('/api/shares/:id/change', byIp, async (c) => {
    const id = c.req.param('id');
    const s = SHARE_ID.test(id) ? await publicShare(deps.db, id, deps.now()) : null;
    if (!s) return gone(c);
    c.header('Cache-Control', 'no-store');
    const user = await userOf(c);
    if (user && user === await ownerOf(id)) {
      // the maker's own project behind the page (its "For games" link opens that track, not a copy)
      const own = (await deps.db.query<{ slug: string }>('select p.slug from shares s join projects p on p.id = s.project_id where s.id = $1 and p.owner_id = $2', [id, user])).rows[0];
      return c.json({ state: 'own' satisfies ChangeState, ...(own ? { project: own.slug } : {}) });
    }
    // the cookie is made here, on the page's first request: two tabs of one browser are one visitor from then on
    const vid = await kit.visitor(c, true);
    const row = vid ? await versionOf(deps.db, id, vid) : null;
    if (row?.code && !row.taken_down_at) {
      const v = await publicVersion(deps.db, id, row.id);
      if (v) return c.json({ state: 'used' satisfies ChangeState, version: view(v, vid) });
    }
    if (!s.remix) return c.json({ state: 'off' satisfies ChangeState });
    // a version taken down, or tries used with nothing made: nothing more to try here
    if (row && (row.code || row.tries >= kit.changeTries)) return c.json({ state: 'spent' satisfies ChangeState });
    return c.json({ state: 'open' satisfies ChangeState });
  });

  app.post('/api/shares/:id/change', byIp, async (c) => {
    const id = c.req.param('id');
    const parsed = kit.changeBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) return c.json({ error: 'Say what to change, in a few words.', code: 'invalid' }, 400);
    const chip = 'chip' in parsed.data ? parsed.data.chip : null;
    const ask = 'chip' in parsed.data ? kit.chips[parsed.data.chip] : cleanRequest(parsed.data.change);
    if (ask.length < 3) return c.json({ error: 'Say what to change, in a few words.', code: 'invalid' }, 400);
    const s = SHARE_ID.test(id) ? await publicShare(deps.db, id, deps.now()) : null;
    if (!s) return gone(c);
    const user = await userOf(c);
    // the maker changes their track in the editor, on their own allowance: never from the visitors' budget
    if (user && user === await ownerOf(id)) return c.json({ error: 'This is your own track. Change it in Shawarma.', code: 'own' }, 409);
    const vid = (await kit.visitor(c, true))!;
    const row = await versionOf(deps.db, id, vid);
    // made already (another tab, a reload, a second tap, a script): the same version again, and no model call
    if (row?.code) {
      const v = row.taken_down_at ? null : await publicVersion(deps.db, id, row.id);
      return v ? c.json({ version: view(v, vid), used: true, ...packs }) : c.json({ fallback: true, left: false });
    }
    if (!s.remix) return c.json({ error: 'The maker turned remixing off for this track.', code: 'remix_off' }, 403);
    const mine = `${id}:${vid}`;
    if (changing.has(mine)) return c.json({ error: 'Your track is still being changed.', code: 'busy' }, 409);
    changing.add(mine);
    perShare.set(id, (perShare.get(id) ?? 0) + 1);
    try {
      return await make(c, { id, code: s.code }, vid, user, ask, chip, row?.tries ?? 0);
    } finally {
      changing.delete(mine);
      const n = (perShare.get(id) ?? 1) - 1;
      if (n > 0) perShare.set(id, n); else perShare.delete(id);
    }
  });
  const make = async (c: Context<AppEnv>, share: { id: string; code: string }, vid: string, user: string | null, ask: string, chip: string | null, tries: number) => {
    const hold = kit.holdKey(vid, 'share');
    const holdUsd = kit.changeHoldUsd(share.code.length);
    /** `left`: whether this visitor's change of this track can still be asked. */
    const fallback = async (why: string, left: boolean) => {
      deps.reservations.clear(hold);
      await kit.count('share-change-fallback').catch(() => {});
      log.info('share change fallback', { why });
      return c.json({ fallback: true, left });
    };
    if (tries >= kit.changeTries) return fallback('tries used', false);
    if ((perShare.get(share.id) ?? 0) > SHARE_CHANGES_AT_ONCE) return fallback('track busy', true);
    const client = await deps.client({ thread: {} });
    if (!client) return fallback('no key', true);
    const refused = await visitorRefusal(deps.db, deps.limits, hold, deps.now(), { estimateUsd: holdUsd, reservations: deps.reservations });
    if (refused) return fallback(`budget ${refused}`, true);
    // the hold from here on: changes started at the same moment all count against the budget
    deps.reservations.set(hold, holdUsd, 'visitor');
    const ip = clientIp(c);
    if (!(await kit.takeIpTurn(ip))) return fallback('ip limit', true);
    if (!(await hitRate(deps.db, shareDayKey(share.id), shareDayRule, deps.now())).ok) {
      await kit.giveBackIpTurn(ip);
      return fallback('track limit', true);
    }
    // this turn's place, taken in the database before the model is called (shares/versions.ts claimVersionTurn)
    const claimed = await claimVersionTurn(deps.db, { id: kit.newId(), shareId: share.id, visitorId: vid, userId: user, request: ask, chip, maxTries: kit.changeTries, now: deps.now() });
    if (!claimed) {
      // not counted against the IP or the track: no model turn was started
      await kit.giveBackIpTurn(ip);
      await giveBack(shareDayKey(share.id));
      const now = await versionOf(deps.db, share.id, vid);
      const v = now?.code && !now.taken_down_at ? await publicVersion(deps.db, share.id, now.id) : null;
      if (v) { deps.reservations.clear(hold); return c.json({ version: view(v, vid), used: true, ...packs }); }
      return fallback('no turn', false);
    }
    const left = claimed.tries < kit.changeTries;
    // the track as the database gave it to this turn (the maker may have updated the share since the page loaded)
    const { code, spent } = await kit.changeTurn({ client, vid, code: claimed.baseCode, ask, preface: SHARE_CHANGE_PREFACE, hold, holdUsd });
    await addVersionCost(deps.db, claimed.id, spent).catch(() => {});
    if (!code || code === claimed.baseCode) return fallback('no change', left);
    // written once, and never onto a share the maker stopped while the model worked (the row is gone then)
    await saveVersion(deps.db, claimed.id, code, deps.now());
    const saved = await publicVersion(deps.db, share.id, claimed.id);
    if (!saved) return fallback('gone', false);
    // the maker is told (in the app): shares/pass.ts
    await notifyOwnerOfVersion(deps.db, saved.id, deps.now()).catch((e) => log.warn('version notice failed', { err: e }));
    await kit.count('share-changed').catch(() => {});
    return c.json({ version: view(saved, vid), ...packs });
  };

  // ---- "Send it back" by taps: no model, no money (shares/pass.ts) -------------------------------------------------
  const tapKeys = (shareId: string, vid: string, ip: string) => [
    [`shareTapVisitor:${vid}`, TAP_SENDS_PER_VISITOR], [`shareTapIp:${ip}`, TAP_SENDS_PER_IP], [`shareTap:${shareId}`, TAP_SENDS_PER_SHARE],
  ] as const;
  const sending = new Set<string>();
  app.post('/api/shares/:id/taps', byIp, async (c) => {
    const id = c.req.param('id');
    const parsed = tapsBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) return c.json({ error: 'Those changes do not fit this track. Load the page again.', code: 'invalid' }, 400);
    const s = SHARE_ID.test(id) ? await publicShare(deps.db, id, deps.now()) : null;
    if (!s) return gone(c);
    const user = await userOf(c);
    if (user && user === await ownerOf(id)) return c.json({ error: 'This is your own track. Change it in Shawarma.', code: 'own' }, 409);
    const vid = (await kit.visitor(c, true))!;
    const row = await versionOf(deps.db, id, vid);
    // this visitor has their version already (by taps or by words, another tab, a second tap): the same one again
    const mineAlready = async () => {
      const now = await versionOf(deps.db, id, vid);
      const v = now?.code && !now.taken_down_at ? await publicVersion(deps.db, id, now.id) : null;
      return v ? c.json({ version: view(v, vid), used: true, ...packs }) : c.json({ error: 'You already changed this track once.', code: 'used' }, 409);
    };
    if (row?.code) return mineAlready();
    if (!s.remix) return c.json({ error: 'The maker turned remixing off for this track.', code: 'remix_off' }, 403);
    // the taps against the track as it is now: only what it offers, and something must change
    const tapped = tappedTrack(s.code, parsed.data.taps);
    if (!tapped) return c.json({ error: 'Those changes do not fit this track. Load the page again.', code: 'invalid' }, 400);
    const mine = `${id}:${vid}`;
    if (sending.has(mine)) return c.json({ error: 'Your version is still being sent.', code: 'busy' }, 409);
    sending.add(mine);
    const taken: string[] = [];
    const giveAllBack = async () => { for (const k of taken) await giveBack(k); };
    try {
      for (const [key, rule] of tapKeys(id, vid, clientIp(c))) {
        const r = await hitRate(deps.db, key, rule, deps.now());
        if (!r.ok) {
          await giveAllBack();
          c.header('Retry-After', String(r.retryAfterSec));
          return c.json({ error: 'That is enough versions sent back for today. Try again tomorrow.', code: 'send_limit' }, 429);
        }
        taken.push(key);
      }
      // it plays, or it is not stored: the check an AI change must pass, on the code the server made itself
      let plays = false;
      try {
        const rep = await inspect(tapped.code, { user: 'public-shares' });
        plays = rep.ok && rep.sectionEventCounts.some((n) => n > 0);
      } catch (e) {
        await giveAllBack();
        log.warn('tap version check failed', { err: e });
        return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
      }
      if (!plays) {
        await giveAllBack();
        return c.json({ error: 'That version does not play. Change something else and send it again.', code: 'not_playable' }, 422);
      }
      const saved = await saveTapVersion(deps.db, { id: kit.newId(), shareId: id, visitorId: vid, userId: user, taps: tapped.taps, code: tapped.code, baseCode: s.code, now: deps.now() });
      if (!saved) {
        // another tab wrote first, or the maker stopped sharing or updated the track meanwhile: nothing was sent
        await giveAllBack();
        if ((await versionOf(deps.db, id, vid))?.code) return mineAlready();
        return (await publicShare(deps.db, id, deps.now())) ? c.json({ error: 'The maker just updated this track. Load the page again.', code: 'updated' }, 409) : gone(c);
      }
      const v = await publicVersion(deps.db, id, saved);
      if (!v) return gone(c);
      await notifyOwnerOfVersion(deps.db, saved, deps.now()).catch((e) => log.warn('version notice failed', { err: e }));
      await kit.count('share-tapped').catch(() => {});
      return c.json({ version: view(v, vid), ...packs });
    } finally {
      sending.delete(mine);
    }
  });

  // the pre-flight check of the track with a friend's taps, before it is sent: the code is the server's own (the
  // shared track and the taps), never the browser's; one answer per track and set of taps, kept
  const tapPrechecked = new Map<string, object>();
  app.post('/api/shares/:id/taps/precheck', byIp, async (c) => {
    const parsed = tapsBody.safeParse(await c.req.json().catch(() => undefined));
    const id = c.req.param('id');
    const s = SHARE_ID.test(id) ? await publicShare(deps.db, id, deps.now()) : null;
    if (!s) return gone(c);
    const tapped = parsed.success ? tappedTrack(s.code, parsed.data.taps) : null;
    if (!tapped) return c.json({ ok: false, error: 'Only the shared track can be checked here.' }, 400);
    const key = `${s.id}:${s.updatedAt}:${JSON.stringify(tapped.taps)}`;
    const hit = tapPrechecked.get(key);
    if (hit) return c.json(hit);
    if (limitsOn) {
      for (const [k, rule] of [[`sharePrecheck:taps:ip:${clientIp(c)}`, TAP_PRECHECK_IP_RULE], ['sharePrecheck:taps:all', TAP_PRECHECK_ALL_RULE]] as const) {
        const r = await hitRate(deps.db, k, rule, deps.now());
        if (!r.ok) { c.header('Retry-After', String(r.retryAfterSec)); return c.json({ error: rateMessage('inspect', r.retryAfterSec), code: 'rate_limited' }, 429); }
      }
    }
    let answer: object;
    try {
      answer = { ok: true, ...(await deps.precheck(tapped.code, { user: 'public-shares' })) };
    } catch (e) {
      if (!(e instanceof CheckHangError)) return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
      answer = { ok: false, hang: true, error: e.message };
    }
    if (tapPrechecked.size >= 2000) tapPrechecked.delete(tapPrechecked.keys().next().value!);
    tapPrechecked.set(key, answer);
    return c.json(answer);
  });

  app.get('/api/shares/:id/versions/:vid', byIp, async (c) => {
    const v = await publicVersion(deps.db, c.req.param('id'), c.req.param('vid'));
    if (!v) return gone(c);
    c.header('Cache-Control', 'no-store');
    return c.json({ ...view(v, await kit.visitor(c, false)), ...packs });
  });

  // the pre-flight check: only the version itself, never other code; limited like the shared track's own
  const prechecked = new Map<string, object>();
  app.post('/api/shares/:id/versions/:vid/precheck', byIp, async (c) => {
    let code = '';
    try { code = String(((await c.req.json()) as { code?: unknown }).code ?? ''); } catch { /* bad body */ }
    const v = await publicVersion(deps.db, c.req.param('id'), c.req.param('vid'));
    if (!v) return gone(c);
    if (code !== v.code) return c.json({ ok: false, error: 'Only the shared track can be checked here.' }, 400);
    // a version's code never changes: one answer each, kept
    const hit = prechecked.get(v.id);
    if (hit) return c.json(hit);
    if (limitsOn) {
      for (const [key, rule] of [[`sharePrecheck:ip:${clientIp(c)}`, PRECHECK_IP_RULE], ['sharePrecheck:all', PRECHECK_ALL_RULE]] as const) {
        const r = await hitRate(deps.db, key, rule, deps.now());
        if (!r.ok) { c.header('Retry-After', String(r.retryAfterSec)); return c.json({ error: rateMessage('inspect', r.retryAfterSec), code: 'rate_limited' }, 429); }
      }
    }
    let answer: object;
    try {
      answer = { ok: true, ...(await deps.precheck(v.code, { user: 'public-shares' })) };
    } catch (e) {
      if (!(e instanceof CheckHangError)) return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
      answer = { ok: false, hang: true, error: e.message };
    }
    if (prechecked.size >= 1000) prechecked.delete(prechecked.keys().next().value!);
    prechecked.set(v.id, answer);
    return c.json(answer);
  });

  app.post('/api/shares/:id/versions/:vid/report', byIp, async (c) => {
    const parsed = reportBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) return c.json({ error: 'Invalid request.', code: 'bad_request' }, 400);
    const id = c.req.param('id');
    const vid = c.req.param('vid');
    if (!SHARE_ID.test(id) || !VERSION_ID.test(vid)) return gone(c);
    const who = kit.ipHash(c);
    if (limitsOn) {
      const r = await hitRate(deps.db, `shareReport:ip:${clientIp(c)}`, REPORT_IP_RULE, deps.now());
      if (!r.ok) { c.header('Retry-After', String(r.retryAfterSec)); return c.json({ error: rateMessage('reports', r.retryAfterSec), code: 'rate_limited' }, 429); }
    }
    if (!(await publicVersion(deps.db, id, vid))) return gone(c);
    // one report per visitor per version a day: a repeat is thanked, not counted again
    if (!(await hitRate(deps.db, `shareReport:${id}:${vid}:${who}`, REPORT_ONCE_RULE, deps.now())).ok) return c.json({ ok: true });
    if (!(await reportVersion(deps.db, id, vid, parsed.data.reason))) return gone(c);
    const said = parsed.data.reason.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim().slice(0, 140) || 'no reason';
    if (reportAlert && deps.publicUrl) void reportAlert(`a friend's version of a shared track reported: ${deps.publicUrl.replace(/\/+$/, '')}/s/${id}/v/${vid} (${said}); take it down in /admin if needed`);
    return c.json({ ok: true });
  });
}
