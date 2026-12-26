// Shared songs' routes (hosted mode; shares.ts has the rules).
// Owner (signed in):  GET/POST/PUT/DELETE /api/projects/:id/share, PUT /api/account/nickname,
//                     PUT /api/projects/:id/share/for and GET /api/someone/room ("A track for someone")
// Public (no sign-in): GET /api/shares/:id, GET /api/shares/:id/card.png, POST /api/shares/:id/{play,precheck,report}
// Visitor, signed in:  POST /api/shares/:id/remix (counts against their project limit),
//                      POST /api/shares/:id/versions/:vid/remix ("Keep my version": a friend's version, the same way)
// Operator:            GET /api/admin/shares, POST /api/admin/shares/:id/take-down,
//                      POST /api/admin/share-versions/:vid/take-down (one friend's version; the maker's track stays)
// A friend's one free change of a shared track and the version it makes (public): demo/shareChange.ts.
// "Pass the track", the maker's side (the friends' versions on offer, Keep mine / Keep theirs): shares/passRoutes.ts.
// The page /s/:id (and /ar/s/:id in Arabic), and a friend's version of it, /s/:id/v/:vid (never indexed): the app shell with the track's title, description and preview picture in
// its head (served here, before the static files), and noindex until the track has enough plays.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AlertSender } from '../alerts';
import type { AppEnv } from '../auth/context';
import { clientIp, hitRate, rateMessage, type Limiter, type RateName, type RateRule } from '../auth/limits';
import { CheckHangError } from '../check/client';
import type { Db } from '../db';
import { projectLimit } from '../http/hosted';
import { hostAllowed } from '../http/guard';
import { pageSecurityHeaders, type PolicyOptions } from '../http/securityHeaders';
import { isAdmin } from '../operator/admin';
import { cleanSource, fromMonitor, SOURCE_COOKIE } from '../operator/sources';
import { rateLimitedAlert } from '../monitoring';
import type { ProjectStore } from '../projects/store';
import { shareCardPng } from './card';
import {
  countPlay, listShares, nicknameOf, ownShare, publicShare, remixShare, reportShare, setNickname, setRemix, setShareFor, shareBlocked, shareProject,
  ShareError, SHARE_ID, stopSharing, takeDown, REPORT_REASON_MAX, type PublicShare,
  PLAY_ONCE_RULE, PRECHECK_ALL_RULE, PRECHECK_IP_RULE, REPORT_IP_RULE, REPORT_ONCE_RULE,
} from './shares';
import { publicVersion, remixVersion, takeDownVersion, VERSION_ID, type PublicVersion } from './versions';
import { registerPass } from './passRoutes';
import { dropShareVideo } from '../render/shareVideo';
import { queueShareAudio } from '../render/shareAudio';
import { countShareEvent, registerEmbed, shareVideoVersion } from './embed';
import { setCookie, getCookie } from 'hono/cookie';
import { DIRS, LANGS, localePath, OG_LOCALES, SOMEONE_OCCASIONS, SOMEONE_RELATIONS, someoneFor, someoneLine, splitLangPath, type Lang } from '@shawarma/shared';
import { t } from '../i18n';

export interface ShareDeps {
  db: Db;
  store: ProjectStore;
  limiter: Limiter;
  adminEmails: ReadonlySet<string>;
  publicUrl: string;
  packsUrl?: string | undefined;
  cacheDir: string;
  secureCookies: boolean;
  alert: AlertSender;
  precheck: (code: string, who: { user?: string }) => Promise<object>;
  now: () => Date;
  /** Production: the built app, whose index.html the song page is made from. */
  appDist?: string | undefined;
  security?: PolicyOptions | undefined;
  publicHost?: string | undefined;
  /** The public routes' own per-IP limits (prechecks, reports); off in local and test runs (default on). Plays and
   * reports still count once per visitor a day either way. */
  limitsOn?: boolean | undefined;
  /** The track was saved by "Keep theirs" (shares/pass.ts): what a normal save does next (the search index). */
  onSaved?: ((owner: string, slug: string, code: string) => Promise<void>) | undefined;
}

/** Answers kept per shared version (share id + its update time): the code of a version never changes. */
const PRECHECK_CACHE_MAX = 1000;

/** Public API paths (no sign-in); the routes themselves rate-limit by IP. */
export function isPublicShareApi(method: string, p: string): boolean {
  if (!p.startsWith('/api/shares/')) return false;
  const rest = p.slice('/api/shares/'.length).split('/');
  if (!SHARE_ID.test(rest[0] ?? '')) return false;
  if (method === 'GET' || method === 'HEAD') return rest.length === 1 || (rest.length === 2 && ['card.png', 'audio.mp3', 'audio.json', 'preview.mp4'].includes(rest[1]));
  return method === 'POST' && rest.length === 2 && ['play', 'precheck', 'report'].includes(rest[1]);
}

// noNickname: an older phone page's "Share a link"; the page then says no maker ("Made in Shawarma")
const shareBody = z.object({ update: z.boolean().optional(), noNickname: z.boolean().optional() }).strict();
const remixBody = z.object({ remix: z.boolean() }).strict();
const nicknameBody = z.object({ nickname: z.string().max(100) }).strict();
const precheckBody = z.object({ code: z.string().max(200_000) }).strict();
const reportBody = z.object({ reason: z.string().max(REPORT_REASON_MAX) }).strict();
const takeDownBody = z.object({ down: z.boolean() }).strict();
// "A track for someone": the line above the title, only from the two fixed lists (never words of the maker's)
const forBody = z.object({ occasion: z.enum(SOMEONE_OCCASIONS), relation: z.enum(SOMEONE_RELATIONS) }).strict();

async function parse<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw new ShareError('Invalid request.', 400, 'bad_request'); }
  const r = schema.safeParse(raw);
  if (!r.success) throw new ShareError('Invalid request.', 400, 'bad_request');
  return r.data;
}

const handle = <E extends AppEnv>(fn: (c: Context<E>) => Promise<Response>) => async (c: Context<E>) => {
  try { return await fn(c); } catch (e) {
    if (e instanceof ShareError) return c.json({ error: e.message, code: e.code }, e.status);
    throw e;
  }
};

/** What the song page needs: the song, and where the sound packs are. */
const pageView = (s: PublicShare, packsUrl?: string) => ({
  id: s.id, name: s.name, code: s.code, maker: s.maker, remix: s.remix, plays: s.plays, remixes: s.remixes,
  createdAt: s.createdAt, updatedAt: s.updatedAt, ...(packsUrl ? { packsUrl } : {}), ...(s.for ? { for: s.for } : {}),
});

/** The `:id` of the route (empty when missing). */
const pid = (c: Context) => c.req.param('id') ?? '';

const escAttr = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The app shell's head with this track's title, description and preview picture (and noindex while it's new), in
 * `lang`: /ar/s/<id> is the same page in Arabic (`<html lang="ar" dir="rtl">`, Arabic words from the server
 * catalogue), each naming the other as its language twin.
 * `video`: the version of the share's MP4 while there is one (render/shareVideo.ts): chat apps that play a link in
 * place (Discord) need og:video and a video og:type. They then show the title alone, so it says where it was made.
 */
export function songPageHtml(shell: string, s: PublicShare | null, publicUrl: string, lang: Lang = 'en', version: PublicVersion | null = null, video: number | null = null): string {
  const base = publicUrl.replace(/\/+$/, '');
  const title = s
    ? (version ? t(lang, 'share.versionTitle', { name: s.name }) : s.maker ? t(lang, 'share.titleBy', { name: s.name, maker: s.maker }) : t(lang, 'share.title', { name: s.name }))
    : t(lang, 'share.notFoundTitle');
  const description = s ? t(lang, 'share.description') : t(lang, 'error.share.gone');
  // a friend's version has its own address, is never indexed, and names no canonical page or language twin
  const pageUrl = (l: Lang) => (s ? `${base}${localePath(l, version ? `/s/${s.id}/v/${version.id}` : `/s/${s.id}`)}` : '');
  const plays = s && !version && video !== null ? `${base}/api/shares/${s.id}/preview.mp4?v=${video}` : null;
  const cardTitle = plays && s ? t(lang, s.maker ? 'share.cardTitleBy' : 'share.cardTitle', { name: s.name, maker: s.maker ?? '' }) : title;
  const tags = [
    `<meta name="description" content="${escAttr(description)}">`,
    `<meta property="og:type" content="${plays ? 'video.other' : 'music.song'}">`,
    ...(plays ? [
      `<meta property="og:video" content="${escAttr(plays)}">`, ...(plays.startsWith('https:') ? [`<meta property="og:video:secure_url" content="${escAttr(plays)}">`] : []),
      `<meta property="og:video:type" content="video/mp4"><meta property="og:video:width" content="1280"><meta property="og:video:height" content="720">`,
    ] : []),
    `<meta property="og:site_name" content="Shawarma">`,
    `<meta property="og:locale" content="${OG_LOCALES[lang]}">`,
    `<meta property="og:title" content="${escAttr(cardTitle)}">`,
    `<meta property="og:description" content="${escAttr(description)}">`,
    s ? `<meta property="og:url" content="${escAttr(pageUrl(lang))}">` : '',
    `<meta property="og:image" content="${escAttr(s ? `${base}/api/shares/${s.id}/card.png?v=${encodeURIComponent(s.updatedAt)}` : `${base}/og.png`)}">`,
    `<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    s?.indexable && !s.for && !version ? '' : `<meta name="robots" content="noindex">`,
    s && !version ? `<link rel="canonical" href="${escAttr(pageUrl(lang))}">` : '',
    // oEmbed (shares/embed.ts): a site given the link can show the player
    s && !version ? `<link rel="alternate" type="application/json+oembed" href="${escAttr(`${base}/oembed?url=${encodeURIComponent(`${base}/s/${s.id}`)}&format=json`)}" title="${escAttr(s.name)}">` : '',
    ...(s && !version ? LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${escAttr(pageUrl(l))}">`) : []),
  ].filter(Boolean).join('\n    ');
  // the app shell says noindex for itself; this page decides on its own (above)
  let page = shell.replace(/\s*<meta name="robots" content="noindex"\s*\/?>/, '');
  if (lang !== 'en') page = page.replace(/<html\b[^>]*>/, `<html lang="${lang}" dir="${DIRS[lang]}">`);
  // replacer functions: the track's name may hold '$&', '$`' or "$'", which a replacement string would expand
  const withTitle = /<title>[\s\S]*?<\/title>/.test(page) ? page.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escAttr(title)}</title>`) : page;
  return withTitle.replace('</head>', () => `    ${tags}\n  </head>`).replace('<div id="root"></div>', () => `<div id="root">${songPageBody(s, base, lang, version)}</div>`);
}

/**
 * The page's words before the app runs (crawlers and link previews do not run it): the track's name and maker and
 * "Made in Shawarma" with a link to the site (in the page's language), the same words
 * studio/app/src/songs/SongPage.tsx then draws in their place. Every shared track is a plain mention of Shawarma.
 */
export function songPageBody(s: PublicShare | null, base: string, lang: Lang = 'en', version: PublicVersion | null = null): string {
  const under = !s ? '' : version
    ? (s.maker ? t(lang, 'share.versionBy', { maker: s.maker }) : t(lang, 'share.versionOf'))
    : (s.maker ? t(lang, 'share.by', { maker: s.maker }) : t(lang, 'share.madeIn'));
  // "A track for someone": one line above the title, from the fixed words only (a value off the lists draws nothing)
  const forWhom = s?.for ? someoneFor(s.for.occasion, s.for.relation) : null;
  const forLine = forWhom && !version ? `<p class="song-for">${escAttr(someoneLine(lang, forWhom))}</p>` : '';
  const main = s
    ? `${forLine}<div class="song-head"><div class="song-title"><h1>${escAttr(s.name)}</h1><p>${escAttr(under)}</p></div></div><p class="song-made">${escAttr(t(lang, 'share.withAi'))}</p>`
    : `<div class="song-missing"><h1>${escAttr(t(lang, 'share.missingHeading'))}</h1><p class="song-about">${escAttr(t(lang, 'share.missingAbout'))}</p></div>`;
  const home = `<a href="${escAttr(`${base}${localePath(lang, '/')}`)}">Shawarma</a>`;
  // the link is markup: the words around it are escaped, the link put in after
  const madeWith = escAttr(t(lang, 'share.madeWith', { link: '\u0000' })).replace('\u0000', home);
  return `<div class="song-page"><main class="song-main">${main}</main><footer class="song-foot"><span>${madeWith}</span></footer></div>`;
}

export function registerShares(app: Hono<AppEnv>, deps: ShareDeps): void {
  const byIp = deps.limiter.rate('songPage');
  const owner = (c: Context<AppEnv>) => c.get('user').id;
  const audioDir = path.join(deps.cacheDir, 'share-audio');
  const limitsOn = deps.limitsOn ?? true;
  // the visitor, for counting once a day: a hash of the IP (no address kept beside the track it played)
  const visitor = (c: Context) => createHash('sha256').update(`shawarma-visitor:${clientIp(c)}`).digest('hex').slice(0, 16);
  /** Over `rule` for `key`: a 429 response (with Retry-After, worded like the limit `name`), else null. */
  const over = async (c: Context, key: string, rule: RateRule, name: RateName): Promise<Response | null> => {
    const r = await hitRate(deps.db, key, rule);
    if (r.ok) return null;
    c.header('Retry-After', String(r.retryAfterSec));
    return c.json({ error: rateMessage(name, r.retryAfterSec), code: 'rate_limited' }, 429);
  };
  // one report alert per 10 minutes (the next says how many were held back); every report is in /admin
  const reportAlert = rateLimitedAlert(deps.alert);
  const prechecked = new Map<string, object>();

  // ---- owner -------------------------------------------------------------------------------------------
  app.get('/api/projects/:id/share', handle(async (c) => c.json({
    share: await ownShare(deps.db, owner(c), pid(c)), nickname: await nicknameOf(deps.db, owner(c)),
    // a share would be refused (taken down after a report, also as a copy): the chat's "Share this track" line stays away
    blocked: await shareBlocked(deps.db, owner(c), pid(c)),
  })));
  app.post('/api/projects/:id/share', deps.limiter.rate('saves'), handle(async (c) => {
    const { update, noNickname } = await parse(c, shareBody);
    // no nickname asked first: an account with none gets a default name with its first share (defaultName.ts), and the
    // answer says the name the page shows. An older phone page sends noNickname: no name.
    const share = await shareProject(deps.db, owner(c), pid(c), { update: Boolean(update), noNickname: Boolean(noNickname), defaultName: true, now: deps.now() });
    return c.json({ share, nickname: await nicknameOf(deps.db, owner(c)) });
  }));
  app.put('/api/projects/:id/share', handle(async (c) => {
    const { remix } = await parse(c, remixBody);
    return c.json({ share: await setRemix(deps.db, owner(c), pid(c), remix) });
  }));
  // "A track for someone": the line above the title, set by the app right after it shares such a track. A server from
  // before (a deploy in progress) answers 404 and the page simply has no line.
  app.put('/api/projects/:id/share/for', deps.limiter.rate('saves'), handle(async (c) => {
    const f = await parse(c, forBody);
    return c.json({ for: await setShareFor(deps.db, owner(c), pid(c), f) });
  }));
  // the start card's check before its three questions: a new track can be made now, or the plan's limit in its own words
  app.get('/api/someone/room', handle(async (c) => {
    const refused = await projectLimit(deps.db, owner(c), deps.now());
    return c.json(refused ? { ok: false, ...refused } : { ok: true });
  }));
  app.delete('/api/projects/:id/share', handle(async (c) => {
    const share = await stopSharing(deps.db, owner(c), pid(c), deps.now());
    if (share) await dropShareVideo(audioDir, share.id);
    return c.json({ share });
  }));
  // the Share box's "Copy embed code" (share_events 'copy'); a track not shared now counts nothing
  const copiedBody = z.object({ what: z.enum(['embed']) }).strict();
  app.post('/api/projects/:id/share/copied', handle(async (c) => {
    await parse(c, copiedBody);
    const s = await ownShare(deps.db, owner(c), pid(c));
    if (s?.shared) await countShareEvent(deps.db, s.id, 'copy', deps.now());
    return c.json({ ok: true });
  }));
  app.put('/api/account/nickname', handle(async (c) => {
    const { nickname } = await parse(c, nicknameBody);
    return c.json({ nickname: await setNickname(deps.db, owner(c), nickname) });
  }));

  // "Pass the track": the friends' versions sent back to the maker (shares/passRoutes.ts)
  registerPass(app, deps);

  // ---- public ------------------------------------------------------------------------------------------
  app.get('/api/shares/:id', byIp, async (c) => {
    const s = await publicShare(deps.db, pid(c));
    if (!s) return c.json({ error: 'This track isn\'t shared any more.', code: 'not_found' }, 404);
    // a song page is a way in, like a /go link: counted per day, and a later sign-up is marked as coming
    // from a song page (unless a /go link came first)
    if (!cleanSource(getCookie(c, SOURCE_COOKIE))) {
      setCookie(c, SOURCE_COOKIE, 'song', { path: '/', maxAge: 30 * 24 * 3600, httpOnly: true, secure: deps.secureCookies, sameSite: 'Lax' });
    }
    if (!fromMonitor(c)) await countShareEvent(deps.db, s.id, 'view', deps.now());
    if (!fromMonitor(c)) await deps.db.query(
      `insert into source_visits (source, day, visits) values ('song', $1::date, 1)
       on conflict (source, day) do update set visits = source_visits.visits + 1`,
      [deps.now().toISOString().slice(0, 10)],
    );
    c.header('Cache-Control', 'no-store');
    return c.json(pageView(s, deps.packsUrl));
  });
  app.get('/api/shares/:id/card.png', byIp, async (c) => {
    const s = await publicShare(deps.db, pid(c));
    if (!s) return c.redirect('/og.png', 302);
    const png = await shareCardPng(deps.cacheDir, s.updatedAt, s);
    if (!png) return c.redirect('/og.png', 302);
    c.header('Content-Type', 'image/png');
    c.header('Cache-Control', 'public, max-age=3600');
    return c.body(new Uint8Array(png));
  });
  app.post('/api/shares/:id/play', byIp, async (c) => {
    const id = pid(c);
    // { embed: true }: a play in the embed player on another site (shares/embed.ts)
    const embed = await c.req.json().then((b: unknown) => Boolean((b as { embed?: unknown } | null)?.embed === true)).catch(() => false);
    if (!SHARE_ID.test(id) || !(await publicShare(deps.db, id))) return c.json({ ok: true });
    // each visitor's play counts once a day, so a script cannot push a page to indexable
    if ((await hitRate(deps.db, `sharePlay:${id}:${visitor(c)}`, PLAY_ONCE_RULE)).ok) {
      await countPlay(deps.db, id);
      if (!embed && !fromMonitor(c)) await countShareEvent(deps.db, id, 'play', deps.now());
    }
    // the embed's own count, once per visitor a day too
    if (embed && !fromMonitor(c) && (await hitRate(deps.db, `shareEmbedPlay:${id}:${visitor(c)}`, PLAY_ONCE_RULE)).ok) await countShareEvent(deps.db, id, 'embed_play', deps.now());
    return c.json({ ok: true });
  });
  // the pre-flight check for browsers that need it (Safari): only the shared song itself, never other code
  app.post('/api/shares/:id/precheck', byIp, async (c) => {
    const { code } = await parse(c, precheckBody).catch(() => ({ code: '' }));
    const s = await publicShare(deps.db, pid(c));
    if (!s) return c.json({ error: 'This track isn\'t shared any more.', code: 'not_found' }, 404);
    if (code !== s.code) return c.json({ ok: false, error: 'Only the shared track can be checked here.' }, 400);
    // a shared version's code never changes: one answer each, kept
    const key = `${s.id}:${s.updatedAt}`;
    const hit = prechecked.get(key);
    if (hit) return c.json(hit);
    if (limitsOn) {
      const refused = await over(c, `sharePrecheck:ip:${clientIp(c)}`, PRECHECK_IP_RULE, 'inspect')
        ?? await over(c, 'sharePrecheck:all', PRECHECK_ALL_RULE, 'inspect');
      if (refused) return refused;
    }
    let answer: object;
    try {
      // one fairness bucket for every public page: the check service's turns go to people, not to share ids
      answer = { ok: true, ...(await deps.precheck(s.code, { user: 'public-shares' })) };
    } catch (e) {
      if (!(e instanceof CheckHangError)) return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
      answer = { ok: false, hang: true, error: e.message };
    }
    if (prechecked.size >= PRECHECK_CACHE_MAX) prechecked.delete(prechecked.keys().next().value!);
    prechecked.set(key, answer);
    return c.json(answer);
  });
  app.post('/api/shares/:id/report', byIp, handle(async (c) => {
    const { reason } = await parse(c, reportBody);
    const id = pid(c);
    if (limitsOn) {
      const refused = await over(c, `shareReport:ip:${clientIp(c)}`, REPORT_IP_RULE, 'reports');
      if (refused) return refused;
    }
    if (!(await publicShare(deps.db, id))) return c.json({ error: 'This track isn\'t shared any more.', code: 'not_found' }, 404);
    // one report per visitor per track a day: a repeat is thanked, not counted again
    if (!(await hitRate(deps.db, `shareReport:${id}:${visitor(c)}`, REPORT_ONCE_RULE)).ok) return c.json({ ok: true });
    if (!(await reportShare(deps.db, id, reason))) return c.json({ error: 'This track isn\'t shared any more.', code: 'not_found' }, 404);
    const said = reason.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim().slice(0, 140) || 'no reason';
    void reportAlert(`shared song reported: ${deps.publicUrl.replace(/\/+$/, '')}/s/${id} (${said}); take it down in /admin if needed`);
    return c.json({ ok: true });
  }));

  // ---- visitor -----------------------------------------------------------------------------------------
  app.post('/api/shares/:id/remix', deps.limiter.rate('saves'), handle(async (c) => {
    const refused = await projectLimit(deps.db, owner(c), deps.now());
    if (refused) return c.json(refused, 402);
    const id = pid(c);
    if (!SHARE_ID.test(id)) throw new ShareError('This track isn\'t shared any more.', 404, 'not_found');
    return c.json(await remixShare(deps.db, deps.store, owner(c), id));
  }));

  // "Keep my version": a friend's version into the signed-in person's projects, like a remix of the track
  app.post('/api/shares/:id/versions/:vid/remix', deps.limiter.rate('saves'), handle(async (c) => {
    const refused = await projectLimit(deps.db, owner(c), deps.now());
    if (refused) return c.json(refused, 402);
    const id = pid(c);
    const vid = c.req.param('vid') ?? '';
    if (!SHARE_ID.test(id) || !VERSION_ID.test(vid)) throw new ShareError('This track isn\'t shared any more.', 404, 'not_found');
    return c.json(await remixVersion(deps.db, deps.store, owner(c), id, vid));
  }));

  // ---- operator ----------------------------------------------------------------------------------------
  const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) =>
    isAdmin(deps.adminEmails, c.get('user')?.email) ? next() : c.json({ error: 'Not allowed', code: 'forbidden' }, 403);
  app.get('/api/admin/shares', requireAdmin, async (c) => c.json({ shares: await listShares(deps.db) }));
  app.post('/api/admin/shares/:id/take-down', requireAdmin, handle(async (c) => {
    const { down } = await parse(c, takeDownBody);
    if (!(await takeDown(deps.db, pid(c), c.get('user').email, down, deps.now()))) throw new ShareError('No such track.', 404, 'not_found');
    // its MP4 goes with it, and is made again when the take-down is undone
    if (down) await dropShareVideo(audioDir, pid(c)); else await queueShareAudio(deps.db, pid(c));
    return c.json({ shares: await listShares(deps.db) });
  }));
  app.post('/api/admin/share-versions/:vid/take-down', requireAdmin, handle(async (c) => {
    const { down } = await parse(c, takeDownBody);
    if (!(await takeDownVersion(deps.db, c.req.param('vid') ?? '', c.get('user').email, down, deps.now()))) throw new ShareError('No such track.', 404, 'not_found');
    return c.json({ shares: await listShares(deps.db) });
  }));

  // the embed player, its MP3 and peaks, oEmbed (shares/embed.ts)
  registerEmbed(app, { db: deps.db, publicUrl: deps.publicUrl, cacheDir: deps.cacheDir, appDist: deps.appDist, security: deps.security, publicHost: deps.publicHost, now: deps.now, byIp });

  // ---- the page ----------------------------------------------------------------------------------------
  if (deps.appDist) {
    const shellFile = path.join(path.resolve(deps.appDist), 'index.html');
    // the shell and its security headers, read again only when the file changes (a deploy). The headers depend only
    // on the shell's scripts and connect origins, never on the track's words (escaped, so they cannot add a script).
    let shell: { mtimeMs: number; html: string; headers: Record<string, string> | null } | null = null;
    const loadShell = async () => {
      const { mtimeMs } = await fs.stat(shellFile);
      if (shell?.mtimeMs !== mtimeMs) {
        const html = await fs.readFile(shellFile, 'utf8');
        shell = { mtimeMs, html, headers: deps.security ? pageSecurityHeaders(deps.security, html, false) : null };
      }
      return shell;
    };
    // /s/<id> in English, /ar/s/<id> the same page in Arabic; limited per IP like the JSON lookup (ids are short)
    // a friend's version of it: /s/<id>/v/<version id>, the same shell, never indexed; 404 when the version or its
    // track is not public (stopped, taken down, deleted)
    app.on(['GET', 'HEAD'], ['/s/:id', '/ar/s/:id', '/s/:id/v/:vid', '/ar/s/:id/v/:vid'], byIp, async (c) => {
      if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, deps.publicHost)) return c.text('forbidden host', 403);
      const vid = c.req.param('vid');
      const version = vid === undefined ? null : await publicVersion(deps.db, pid(c), vid);
      const s = vid !== undefined && !version ? null : await publicShare(deps.db, pid(c), deps.now());
      const lang = splitLangPath(c.req.path).lang;
      const { html: shellHtml, headers } = await loadShell();
      const html = songPageHtml(shellHtml, s, deps.publicUrl, lang, s ? version : null, s && !version ? await shareVideoVersion(deps.db, audioDir, s.id, s.updatedAt) : null);
      c.header('Content-Type', 'text/html; charset=utf-8');
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('Cache-Control', 'no-cache');
      if (!s?.indexable || s.for || version) c.header('X-Robots-Tag', 'noindex');
      if (headers) for (const [k, v] of Object.entries(headers)) c.header(k, v);
      if (c.req.method === 'HEAD') return c.body(null, s ? 200 : 404);
      return c.html(html, s ? 200 : 404);
    });
  }
}
