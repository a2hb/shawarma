// The embed player: a shared track on other sites.
//   /embed/<id>, /ar/embed/<id>   a small page of its own (dist/embed.html, not the app shell) that any site may frame
//                                 (securityHeaders.ts embedPolicy: frame-ancestors *, no X-Frame-Options). The player
//                                 is drawn here, so it shows before any script; studio/app/src/embed/main.ts plays it.
//                                 ?theme=light|dark|auto (default auto), ?size=small. Never indexed.
//   GET /api/shares/:id/audio.mp3 the shared version's MP3 (render/shareAudio.ts), with byte ranges for seeking
//   GET /api/shares/:id/preview.mp4 the share as a small video, for chat apps that play a link (render/shareVideo.ts)
//   GET /api/shares/:id/audio.json its state, length and the waveform's peaks
//   GET /oembed?url=…/s/<id>      oEmbed (JSON only): a rich iframe of /embed/<id>, 152 tall
// "Make your own" opens /go/embed in a new tab: a visit counted for the source "embed", its cookie, then /?from=embed,
// so a sign-up from it has signup_source 'embed' (operator/sources.ts). A stopped or taken-down track: "not shared any more".
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { DIRS, embedFrame, EMBED_HEIGHT, splitLangPath, type EmbedSize, type Lang } from '@shawarma/shared';
import type { AppEnv } from '../auth/context';
import type { Queryable } from '../db';
import { hostAllowed } from '../http/guard';
import { pageSecurityHeaders, type PolicyOptions } from '../http/securityHeaders';
import { t } from '../i18n';
import { fromMonitor } from '../operator/sources';
import { sendRange } from '../http/sendRange';
import { videoName } from '../render/shareVideo';
import { publicShare, SHARE_ID, type PublicShare } from './shares';

export type ShareEventKind = 'view' | 'play' | 'embed_view' | 'embed_play' | 'copy';

/** One more of `kind` for the share today (UTC). Our own checks and robots are not counted. */
export async function countShareEvent(db: Queryable, shareId: string, kind: ShareEventKind, now: Date): Promise<void> {
  if (!SHARE_ID.test(shareId)) return;
  await db.query(
    `insert into share_events (share_id, kind, day, count) select id, $2, $3::date, 1 from shares where id = $1
     on conflict (share_id, kind, day) do update set count = share_events.count + 1`,
    [shareId, kind, now.toISOString().slice(0, 10)],
  );
}

/** The version of the share's MP4 while its file is there (the page then names it for chat apps), else null. */
export async function shareVideoVersion(db: Queryable, audioDir: string, id: string, updatedAt: string): Promise<number | null> {
  const a = await audioOf(db, id);
  if (!a || a.status !== 'done' || !a.file || a.version.getTime() !== new Date(updatedAt).getTime()) return null;
  return (await fs.stat(path.join(audioDir, videoName(a.file))).catch(() => null)) ? a.version.getTime() : null;
}

interface Audio { status: string; file: string | null; seconds: number | null; peaks: number[] | null; version: Date }
async function audioOf(db: Queryable, id: string): Promise<Audio | null> {
  return (await db.query<Audio>('select status, file, seconds, peaks, version from share_audio where share_id = $1', [id])).rows[0] ?? null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** "1:04" */
export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
/** `n` bar heights (percent, 14..100) from the render's peaks; none yet: a quiet flat line. */
export function bars(peaks: number[] | null, n: number): number[] {
  if (!peaks?.length) return new Array(n).fill(20);
  return Array.from({ length: n }, (_, i) => {
    const from = Math.floor((i * peaks.length) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / n));
    const v = Math.max(...peaks.slice(from, to));
    return Math.max(14, Math.round(v * 100));
  });
}

const PLAY_ICON = '<svg class="ep-ic ep-ic-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" fill="currentColor"/></svg>';
const PAUSE_ICON = '<svg class="ep-ic ep-ic-pause" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>';

/** The player's markup (what the page shows before its script runs): the cover and Play, names, waveform, time and the link. */
export function embedBody(s: PublicShare, audio: Audio | null, base: string, lang: Lang, size: EmbedSize): string {
  const ready = audio?.status === 'done' && audio.file ? audio : null;
  const by = s.maker ? t(lang, 'share.by', { maker: s.maker }) : t(lang, 'share.madeIn');
  const page = `${base}${lang === 'ar' ? '/ar' : ''}/s/${s.id}`;
  const wave = bars(audio?.peaks ?? null, size === 'small' ? 40 : 64).map((h) => `<b style="height:${h}%"></b>`).join('');
  const src = ready ? ` src="/api/shares/${s.id}/audio.mp3?v=${ready.version.getTime()}"` : '';
  const label = ready ? t(lang, 'embed.play') : t(lang, 'embed.preparing');
  return `<div class="ep ep-${size}" data-state="${ready ? 'idle' : 'preparing'}" data-id="${esc(s.id)}" data-play="${esc(t(lang, 'embed.play'))}" data-pause="${esc(t(lang, 'embed.pause'))}"${ready?.seconds ? ` data-seconds="${ready.seconds}"` : ''}${audio?.peaks?.length ? ` data-peaks="${audio.peaks.join(',')}"` : ''}>`
    + `<div class="ep-cover"><button class="ep-play" type="button" aria-label="${esc(label)}"${ready ? '' : ' disabled'}>${PLAY_ICON}${PAUSE_ICON}</button></div>`
    + '<div class="ep-main">'
    + `<div class="ep-top"><div class="ep-names"><p class="ep-title">${esc(s.name)}</p><p class="ep-by">${esc(by)}</p></div>`
    + `<a class="ep-mark" href="${esc(page)}" target="_blank" rel="noopener" title="${esc(t(lang, 'embed.open'))}"><i></i>shawarma.example</a></div>`
    + `<div class="ep-wave" aria-hidden="true">${wave}</div>`
    + `<div class="ep-foot"><span class="ep-time">${ready?.seconds ? clock(ready.seconds) : ''}</span>`
    + `<a class="ep-make" href="${esc(base)}/go/embed" target="_blank" rel="noopener">${esc(t(lang, 'embed.makeOwn'))} <span>${esc(t(lang, 'embed.on'))}</span></a></div>`
    + '</div>'
    + `<audio preload="none"${src}></audio>`
    + '</div>';
}

/** The page for a track that is not shared (any more): its words, still a frameable page. */
function goneBody(lang: Lang, base: string): string {
  return `<div class="ep ep-gone"><p class="ep-title">${esc(t(lang, 'share.missingHeading'))}</p><p class="ep-by">${esc(t(lang, 'share.missingAbout'))}</p>`
    + `<a class="ep-make" href="${esc(base)}/go/embed" target="_blank" rel="noopener">${esc(t(lang, 'embed.makeOwn'))} <span>${esc(t(lang, 'embed.on'))}</span></a></div>`;
}

/** The embed page from its template (dist/embed.html): language, theme, title, noindex and the body in its slot. */
export function embedPageHtml(template: string, body: string, o: { lang: Lang; theme: 'light' | 'dark' | 'auto'; title: string }): string {
  const html = `<html lang="${o.lang}" dir="${DIRS[o.lang]}"${o.theme === 'auto' ? ' data-theme-auto' : ` data-theme="${o.theme}"`}>`;
  return template
    .replace(/<html\b[^>]*>/, () => html)
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(o.title)}</title>`)
    .replace('</head>', () => '  <meta name="robots" content="noindex">\n  </head>')
    .replace('<!--embed-body-->', () => body);
}

export interface EmbedDeps {
  db: Queryable;
  publicUrl: string;
  cacheDir: string;
  appDist?: string | undefined;
  security?: PolicyOptions | undefined;
  publicHost?: string | undefined;
  now: () => Date;
  /** The per-IP limit of the public share routes. */
  byIp: MiddlewareHandler<AppEnv>;
}

const pid = (c: Context) => c.req.param('id') ?? '';
const OEMBED_WIDTH = 600;
const OEMBED_MAX_WIDTH = 1200;

export function registerEmbed(app: Hono<AppEnv>, deps: EmbedDeps): void {
  const base = deps.publicUrl.replace(/\/+$/, '');
  const audioDir = path.join(deps.cacheDir, 'share-audio');

  // ---- the MP3 and its peaks --------------------------------------------------------------------------------
  app.on(['GET', 'HEAD'], ['/api/shares/:id/audio.mp3', '/api/shares/:id/preview.mp4'], deps.byIp, async (c) => {
    const video = c.req.path.endsWith('.mp4');
    const s = await publicShare(deps.db, pid(c), deps.now());
    const a = s ? await audioOf(deps.db, s.id) : null;
    if (!s || !a || a.status !== 'done' || !a.file || a.file.includes('/')) return c.json({ error: 'This track isn\'t shared any more.', code: 'not_found' }, 404);
    const file = path.join(audioDir, video ? videoName(a.file) : a.file);
    const size = (await fs.stat(file).catch(() => null))?.size;
    if (size === undefined) return c.json({ error: 'The track\'s sound is not ready yet.', code: 'not_ready' }, 404);
    c.header('Content-Type', video ? 'video/mp4' : 'audio/mpeg');
    // the address carries the version (?v=), so a copy may be kept; a stop of sharing is checked on the next request
    const thisVersion = video && c.req.query('v') === String(a.version.getTime());
    c.header('Cache-Control', thisVersion ? 'public, max-age=604800, immutable' : 'public, max-age=300');
    // a cache in front of the site (not a person's own) asks again soon, so a stopped track is gone there too
    if (thisVersion) c.header('CDN-Cache-Control', 'public, max-age=300');
    return sendRange(c, file, size);
  });
  app.get('/api/shares/:id/audio.json', deps.byIp, async (c) => {
    const s = await publicShare(deps.db, pid(c), deps.now());
    if (!s) return c.json({ error: 'This track isn\'t shared any more.', code: 'not_found' }, 404);
    const a = await audioOf(deps.db, s.id);
    c.header('Cache-Control', 'no-store');
    return c.json({ status: a?.status ?? 'none', seconds: a?.status === 'done' ? a.seconds : null, peaks: a?.status === 'done' ? a.peaks : null });
  });

  // ---- oEmbed --------------------------------------------------------------------------------------------------
  app.get('/oembed', deps.byIp, async (c) => {
    const format = c.req.query('format') ?? 'json';
    if (format !== 'json') return c.text('Only format=json is offered.', 501);
    let u: URL;
    try { u = new URL(c.req.query('url') ?? ''); } catch { return c.text('Not found', 404); }
    const m = /^(?:\/ar)?\/(?:s|embed)\/([a-z0-9]{6,12})\/?$/.exec(u.pathname);
    if (u.origin !== new URL(base).origin || !m) return c.text('Not found', 404);
    const s = await publicShare(deps.db, m[1], deps.now());
    if (!s) return c.text('Not found', 404);
    const asked = Number(c.req.query('maxwidth'));
    const width = Number.isFinite(asked) && asked > 0 ? Math.min(Math.floor(asked), OEMBED_MAX_WIDTH) : OEMBED_WIDTH;
    c.header('Cache-Control', 'public, max-age=300');
    return c.json({
      version: '1.0', type: 'rich', provider_name: 'Shawarma', provider_url: base, title: s.name,
      ...(s.maker ? { author_name: s.maker } : {}),
      html: embedFrame(base, s.id, s.name), width, height: EMBED_HEIGHT.player,
      thumbnail_url: `${base}/api/shares/${s.id}/card.png?v=${encodeURIComponent(s.updatedAt)}`, thumbnail_width: 1200, thumbnail_height: 630,
    });
  });

  // ---- the page ------------------------------------------------------------------------------------------------
  if (!deps.appDist) return;
  const file = path.join(path.resolve(deps.appDist), 'embed.html');
  let page: { mtimeMs: number; html: string; headers: Record<string, string> | null } | null = null;
  const load = async () => {
    const { mtimeMs } = await fs.stat(file);
    if (page?.mtimeMs !== mtimeMs) {
      const html = await fs.readFile(file, 'utf8');
      page = { mtimeMs, html, headers: deps.security ? pageSecurityHeaders(deps.security, html, 'embed') : null };
    }
    return page;
  };
  app.on(['GET', 'HEAD'], ['/embed/:id', '/ar/embed/:id'], deps.byIp, async (c) => {
    if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, deps.publicHost)) return c.text('forbidden host', 403);
    const lang = splitLangPath(c.req.path).lang;
    const q = c.req.query('theme');
    const theme = q === 'light' || q === 'dark' ? q : 'auto';
    const size: EmbedSize = c.req.query('size') === 'small' ? 'small' : 'player';
    const s = await publicShare(deps.db, pid(c), deps.now());
    const { html: template, headers } = await load();
    const body = s ? embedBody(s, await audioOf(deps.db, s.id), base, lang, size) : goneBody(lang, base);
    const title = s ? t(lang, 'embed.title', { name: s.name }) : t(lang, 'share.notFoundTitle');
    // ?preview: the maker's own Share box shows the player; not a site's view
    if (s && c.req.method === 'GET' && !fromMonitor(c) && c.req.query('preview') === undefined) await countShareEvent(deps.db, s.id, 'embed_view', deps.now());
    c.header('Content-Type', 'text/html; charset=utf-8');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Robots-Tag', 'noindex');
    c.header('Cache-Control', 'no-cache');
    if (headers) for (const [k, v] of Object.entries(headers)) c.header(k, v);
    if (c.req.method === 'HEAD') return c.body(null, s ? 200 : 404);
    return c.html(embedPageHtml(template, body, { lang, theme, title }), s ? 200 : 404);
  });
}
