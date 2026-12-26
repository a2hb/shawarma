// A game table board given to another game master by a link (migration 101). Hosted only. Not the player link
// (room.ts), which lets the table listen: this one gives a copy to keep and change.
//   POST   /api/table/boards { night }          makes the link (signed in: the night's one link again, with what it holds now)
//   GET    /api/table/boards/:id                the board, for anyone with the link
//   GET    /api/table/boards/:id/own            its owner: how many copies were made, whether it was taken down, what it holds
//   PUT    /api/table/boards/:id { night }      its owner: puts today's board in it
//   DELETE /api/table/boards/:id                its owner: the link stops, the copy here is deleted
//   POST   /api/table/boards/:id/copied         someone made it theirs (counted once a visitor a day)
//   POST   /api/table/boards/:id/report         { reason }: like a track's report (shares/routes.ts), same limits, same alert
//   GET    /api/admin/table-boards              POST …/:id/take-down { down }
// The page: /table/b/<id>, /ar/table/b/<id>, never indexed.
// The owner is the account it was made with; without one, whoever has the key that browser was given (X-Table-Key).
// What a link holds is stripped here too (sharedNight), whatever a browser sends: no private notes, no folder. No answer
// to a visitor says whose it is.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BOARD_ID, boardPath, DIRS, localePath, OG_LOCALES, parseNight, sharedNight, splitLangPath, type Lang, type Night } from '@shawarma/shared';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AlertSender } from '../alerts';
import type { AppEnv } from '../auth/context';
import { clientIp, hitRate, rateMessage, type RateName, type RateRule } from '../auth/limits';
import type { Db, Queryable } from '../db';
import { shellReader } from '../http/appShell';
import { hostAllowed } from '../http/guard';
import type { PolicyOptions } from '../http/securityHeaders';
import { t } from '../i18n';
import { rateLimitedAlert } from '../monitoring';
import { isAdmin } from '../operator/admin';
import { REPORT_IP_RULE, REPORT_ONCE_RULE, REPORT_REASON_MAX } from '../shares/shares';

/** A link made without an account goes when nobody opened it for so many days. */
export const BOARD_DAYS = 180;
const MAKE_RULE: RateRule = { limit: 20, windowSec: 3600 };
const READ_RULE: RateRule = { limit: 600, windowSec: 600 };
const COPY_ONCE_RULE: RateRule = { limit: 1, windowSec: 86_400 };
const BOARD_BYTES = 100_000;

export const isPublicBoardApi = (method: string, p: string): boolean => {
  if (method === 'POST') return p === '/api/table/boards' || /^\/api\/table\/boards\/[a-z0-9]{10}\/(copied|report)$/.test(p);
  if (method === 'GET' || method === 'HEAD') return /^\/api\/table\/boards\/[a-z0-9]{10}(\/own)?$/.test(p);
  return (method === 'PUT' || method === 'DELETE') && /^\/api\/table\/boards\/[a-z0-9]{10}$/.test(p);
};

export interface BoardDeps {
  db: Db; now: () => Date; userId: (c: Context<AppEnv>) => Promise<string | null>; adminEmails: ReadonlySet<string>; alert: AlertSender;
  publicUrl: string; packsUrl?: string | undefined; appDist?: string | undefined; security?: PolicyOptions | undefined; publicHost?: string | undefined; limitsOn?: boolean;
}

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const newId = () => Array.from(randomBytes(10), (b) => ALPHABET[b % ALPHABET.length]).join('');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const printOf = (n: Night) => sha(JSON.stringify([n.name, n.scenes, n.themes]));

interface Row { id: string; owner_id: string | null; key_hash: string | null; doc: unknown; copies: number; taken_down_at: Date | null; opened_at: Date }
const one = async (db: Queryable, id: string) => (BOARD_ID.test(id) ? (await db.query<Row>('select id, owner_id, key_hash, doc, copies, taken_down_at, opened_at from table_boards where id = $1', [id])).rows[0] : undefined);
const oldest = (now: Date) => new Date(now.getTime() - BOARD_DAYS * 864e5);

/** The board of a link that works: not taken down, its owner's account in order, not left alone for too long. */
export async function publicBoard(db: Queryable, id: string, now = new Date()): Promise<Night | null> {
  if (!BOARD_ID.test(id)) return null;
  const r = await db.query<{ doc: unknown; opened_at: Date }>(
    `select b.doc, b.opened_at from table_boards b left join users u on u.id = b.owner_id
     where b.id = $1 and b.taken_down_at is null and case when b.owner_id is null then b.opened_at > $2 else u.deleted_at is null and u.suspended_at is null end`, [id, oldest(now)]);
  const row = r.rows[0];
  const n = row && parseNight(row.doc);
  if (!n) return null;
  if (now.getTime() - row.opened_at.getTime() > 864e5) await db.query('update table_boards set opened_at = $2 where id = $1', [id, now]);
  return n;
}
/** Links made without an account that nobody opened for BOARD_DAYS. */
export async function purgeBoards(db: Queryable, now = new Date()): Promise<void> {
  await db.query('delete from table_boards where owner_id is null and taken_down_at is null and opened_at <= $1', [oldest(now)]);
}
/** The links of a person's nights (night id to link id). */
export async function boardsOf(db: Queryable, userId: string): Promise<Record<string, string>> {
  const r = await db.query<{ id: string; night_id: string }>("select id, night_id from table_boards where owner_id = $1 and night_id not like 'gone:%'", [userId]);
  return Object.fromEntries(r.rows.map((x) => [x.night_id, x.id]));
}
/** Its owner removes it. One that was taken down leaves its fingerprint only, so the same board is not back by a new link. */
export async function removeBoard(db: Queryable, id: string): Promise<void> {
  await db.query("update table_boards set doc = '{}', night_id = 'gone:' || id where id = $1 and taken_down_at is not null", [id]);
  await db.query('delete from table_boards where id = $1 and taken_down_at is null', [id]);
}
/** The night is deleted: its link goes with it. */
export async function removeNightBoard(db: Queryable, userId: string, nightId: string): Promise<void> {
  const r = await db.query<{ id: string }>('select id from table_boards where owner_id = $1 and night_id = $2', [userId, nightId]);
  for (const x of r.rows) await removeBoard(db, x.id);
}

// ---- operator ----
export interface AdminBoard { id: string; name: string; /** The words in it a person wrote. */ words: string[]; ownerEmail: string | null; copies: number; reports: number; lastReport: string | null; createdAt: string; takenDown: boolean }
/** Reported ones first, then the newest. */
export async function listBoards(db: Queryable, limit = 100): Promise<AdminBoard[]> {
  const r = await db.query<Row & { email: string | null; reports: number; created_at: Date; last_report: string | null }>(
    `select b.*, u.email, (select reason from table_board_reports x where x.board_id = b.id order by x.id desc limit 1) as last_report
     from table_boards b left join users u on u.id = b.owner_id
     order by (b.reports > 0 and b.taken_down_at is null) desc, b.created_at desc limit $1`, [limit]);
  return r.rows.map((b) => {
    const n = parseNight(b.doc);
    return { id: b.id, name: n?.name ?? '', words: n ? [...n.scenes.flatMap((s) => (s.name ? [s.name] : [])), ...n.themes.map((x) => x.name)] : [], ownerEmail: b.email, copies: b.copies, reports: b.reports,
      lastReport: b.last_report, createdAt: b.created_at.toISOString(), takenDown: Boolean(b.taken_down_at) };
  });
}
export async function takeDownBoard(db: Queryable, id: string, admin: string, down: boolean, now = new Date()): Promise<boolean> {
  const r = await db.query<{ owner_id: string | null; night_id: string }>('update table_boards set taken_down_at = $2, taken_down_by = $3 where id = $1 returning owner_id, night_id', down ? [id, now, admin] : [id, null, null]);
  const row = r.rows[0];
  if (!row) return false;
  await db.query('insert into admin_audit (admin_email, action, target_user_id, detail) values ($1, $2, $3, $4)', [admin, down ? 'board_take_down' : 'board_restore', row.owner_id, JSON.stringify({ board: id })]);
  // its owner had removed it meanwhile: nothing is left to bring back
  if (!down && row.night_id.startsWith('gone:')) await removeBoard(db, id);
  return true;
}

// ---- the page's head ----
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** The app's page with this board's name in its head and its first words; never indexed (a link is given, not published). */
export function boardPageHtml(shell: string, b: { name: string; scenes: number } | null, publicUrl: string, lang: Lang = 'en'): string {
  const base = publicUrl.replace(/\/+$/, '');
  const title = !b ? t(lang, 'board.goneTitle') : b.name ? t(lang, 'board.title', { name: b.name }) : t(lang, 'board.titleNoName');
  const about = b ? t(lang, 'board.about', { count: b.scenes }) : t(lang, 'board.goneAbout');
  const heading = b ? b.name || t(lang, 'board.heading') : t(lang, 'error.table.boardGone');
  const tags = [`<meta name="description" content="${esc(about)}">`, '<meta property="og:type" content="website">', '<meta property="og:site_name" content="Shawarma">', `<meta property="og:locale" content="${OG_LOCALES[lang]}">`,
    `<meta property="og:title" content="${esc(title)}">`, `<meta property="og:description" content="${esc(about)}">`, `<meta property="og:image" content="${esc(`${base}/og.png`)}">`,
    '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">', '<meta name="twitter:card" content="summary_large_image">', '<meta name="robots" content="noindex">'].join('\n    ');
  let page = shell.replace(/\s*<meta name="robots" content="noindex"\s*\/?>/, '');
  if (lang !== 'en') page = page.replace(/<html\b[^>]*>/, `<html lang="${lang}" dir="${DIRS[lang]}">`);
  // replacer functions: a name may hold '$&', which a replacement string would expand
  return page.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`).replace('</head>', () => `    ${tags}\n  </head>`)
    .replace('<div id="root"></div>', () => `<div id="root"><main class="tb-missing"><h1>${esc(heading)}</h1><p>${esc(about)}</p><p><a href="${esc(`${base}${localePath(lang, '/table')}`)}">${esc(t(lang, 'board.table'))}</a></p></main></div>`);
}

export function registerBoards(app: Hono<AppEnv>, deps: BoardDeps): void {
  const { db } = deps;
  const id = (c: Context<AppEnv>) => { const x = c.req.param('id') ?? ''; return BOARD_ID.test(x) ? x : ''; };
  const visitor = (c: Context<AppEnv>) => sha(`shawarma-visitor:${clientIp(c)}`).slice(0, 16);
  const noStore = (c: Context<AppEnv>) => c.header('Cache-Control', 'private, no-store');
  const over = async (c: Context<AppEnv>, key: string, rule: RateRule, name: RateName) => {
    if (!deps.limitsOn) return null;
    const r = await hitRate(db, `${key}:${clientIp(c)}`, rule, deps.now());
    if (r.ok) return null;
    c.header('Retry-After', String(r.retryAfterSec));
    return c.json({ error: rateMessage(name, r.retryAfterSec), code: 'rate_limited' }, 429);
  };
  const gone = (c: Context<AppEnv>) => c.json({ error: 'This board is not shared any more.', code: 'not_found' }, 404);
  const down = (c: Context<AppEnv>) => c.json({ error: "This board was taken down after a report and can't be shared again. Write to us if you think that was a mistake.", code: 'taken_down' }, 403);
  const no = (c: Context<AppEnv>) => c.json({ error: 'Only the person who shared this board can change it.', code: 'forbidden' }, 403);
  const reportAlert = rateLimitedAlert(deps.alert);
  /** What goes into a link: the sent night, read and stripped; null when there is nothing in it to share. */
  const sent = async (c: Context<AppEnv>): Promise<{ nightId: string; night: Night } | null> => {
    const b = z.object({ night: z.unknown() }).strict().safeParse(await c.req.json().catch(() => null));
    const n = b.success ? parseNight(b.data.night) : null;
    const night = n && sharedNight(n);
    return n && night!.scenes.length && JSON.stringify(night).length <= BOARD_BYTES ? { nightId: n.id, night: night! } : null;
  };
  const bad = (c: Context<AppEnv>) => c.json({ error: 'This board has no ready scene to share.', code: 'bad_request' }, 400);
  const wasTakenDown = async (n: Night) => Boolean((await db.query('select 1 from table_boards where print = $1 and taken_down_at is not null limit 1', [printOf(n)])).rowCount);
  /** The row, when the request is its owner's; else the answer to give. */
  const owned = async (c: Context<AppEnv>): Promise<Row | Response> => {
    const row = await one(db, id(c));
    if (!row) return gone(c);
    const key = c.req.header('x-table-key');
    if (row.key_hash && key && key.length < 200 && same(sha(key), row.key_hash)) return row;
    return row.owner_id && row.owner_id === (await deps.userId(c)) ? row : no(c);
  };

  app.post('/api/table/boards', async (c) => {
    noStore(c);
    const refused = await over(c, 'tableBoard', MAKE_RULE, 'saves');
    if (refused) return refused;
    const s = await sent(c);
    if (!s) return bad(c);
    if (await wasTakenDown(s.night)) return down(c);
    await purgeBoards(db, deps.now());
    const user = await deps.userId(c), at = deps.now(), doc = JSON.stringify(s.night), print = printOf(s.night);
    if (user) {
      const r = await db.query<{ id: string }>(
        `insert into table_boards (id, owner_id, night_id, doc, print, created_at, updated_at, opened_at) values ($1, $2, $3, $4, $5, $6, $6, $6)
         on conflict (owner_id, night_id) where owner_id is not null do update set doc = excluded.doc, print = excluded.print, updated_at = excluded.updated_at where table_boards.taken_down_at is null
         returning id`, [newId(), user, s.nightId, doc, print, at]);
      return r.rows[0] ? c.json({ id: r.rows[0].id }) : down(c);
    }
    const key = randomBytes(18).toString('base64url'), board = newId();
    await db.query('insert into table_boards (id, key_hash, night_id, doc, print, created_at, updated_at, opened_at) values ($1, $2, $3, $4, $5, $6, $6, $6)', [board, sha(key), 'here', doc, print, at]);
    return c.json({ id: board, key });
  });
  app.get('/api/table/boards/:id', async (c) => {
    noStore(c);
    const refused = await over(c, 'tableBoardRead', READ_RULE, 'songPage');
    if (refused) return refused;
    const night = await publicBoard(db, id(c), deps.now());
    return night ? c.json({ night, signedIn: Boolean(await deps.userId(c)), ...(deps.packsUrl ? { packsUrl: deps.packsUrl } : {}) }) : gone(c);
  });
  app.get('/api/table/boards/:id/own', async (c) => {
    noStore(c);
    const b = await owned(c);
    return b instanceof Response ? b : c.json({ copies: b.copies, takenDown: Boolean(b.taken_down_at), night: parseNight(b.doc) });
  });
  app.put('/api/table/boards/:id', async (c) => {
    const b = await owned(c);
    if (b instanceof Response) return b;
    const s = await sent(c);
    if (!s) return bad(c);
    if (b.taken_down_at || (await wasTakenDown(s.night))) return down(c);
    await db.query('update table_boards set doc = $2, print = $3, updated_at = $4 where id = $1 and taken_down_at is null', [b.id, JSON.stringify(s.night), printOf(s.night), deps.now()]);
    return c.json({ id: b.id });
  });
  app.delete('/api/table/boards/:id', async (c) => {
    const b = await owned(c);
    if (b instanceof Response) return b;
    await removeBoard(db, b.id);
    return c.json({ ok: true });
  });
  app.post('/api/table/boards/:id/copied', async (c) => {
    if (!(await publicBoard(db, id(c), deps.now()))) return gone(c);
    if ((await hitRate(db, `boardCopy:${id(c)}:${visitor(c)}`, COPY_ONCE_RULE, deps.now())).ok) await db.query('update table_boards set copies = copies + 1 where id = $1', [id(c)]);
    return c.json({ ok: true });
  });
  app.post('/api/table/boards/:id/report', async (c) => {
    const refused = await over(c, 'shareReport:ip', REPORT_IP_RULE, 'reports');
    if (refused) return refused;
    const b = z.object({ reason: z.string().max(REPORT_REASON_MAX) }).strict().safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: 'Invalid request.', code: 'bad_request' }, 400);
    if (!(await publicBoard(db, id(c), deps.now()))) return gone(c);
    // one report a visitor a day for each board: a repeat is thanked, not counted again
    if (!(await hitRate(db, `boardReport:${id(c)}:${visitor(c)}`, REPORT_ONCE_RULE, deps.now())).ok) return c.json({ ok: true });
    await db.query('insert into table_board_reports (board_id, reason, created_at) values ($1, $2, $3)', [id(c), b.data.reason.trim(), deps.now()]);
    await db.query('update table_boards set reports = reports + 1 where id = $1', [id(c)]);
    const said = b.data.reason.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim().slice(0, 140) || 'no reason';
    void reportAlert(`shared board reported: ${deps.publicUrl.replace(/\/+$/, '')}${boardPath(id(c))} (${said}); take it down in /admin if needed`);
    return c.json({ ok: true });
  });

  const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => (isAdmin(deps.adminEmails, c.get('user')?.email) ? next() : c.json({ error: 'Not allowed', code: 'forbidden' }, 403));
  app.get('/api/admin/table-boards', requireAdmin, async (c) => c.json({ boards: await listBoards(db) }));
  app.post('/api/admin/table-boards/:id/take-down', requireAdmin, async (c) => {
    const b = z.object({ down: z.boolean() }).strict().safeParse(await c.req.json().catch(() => null));
    if (!b.success || !(await takeDownBoard(db, id(c), c.get('user').email, b.data.down, deps.now()))) return c.json({ error: 'No such board.', code: 'not_found' }, 404);
    return c.json({ boards: await listBoards(db) });
  });

  if (!deps.appDist) return;
  const shell = shellReader(deps.appDist, deps.security);
  app.on(['GET', 'HEAD'], ['/table/b/:id', '/ar/table/b/:id'], async (c) => {
    if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, deps.publicHost)) return c.text('forbidden host', 403);
    const refused = await over(c, 'tableBoardRead', READ_RULE, 'songPage');
    if (refused) return refused;
    const n = await publicBoard(db, id(c), deps.now());
    const { html, headers } = await shell();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'no-cache');
    c.header('X-Robots-Tag', 'noindex');
    if (headers) for (const [k, v] of Object.entries(headers)) c.header(k, v);
    if (c.req.method === 'HEAD') return c.body(null, n ? 200 : 404);
    return c.html(boardPageHtml(html, n && { name: n.name, scenes: n.scenes.length }, deps.publicUrl, splitLangPath(c.req.path).lang), n ? 200 : 404);
  });
}
