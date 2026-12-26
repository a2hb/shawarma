// The rights certificates' routes (certificates/store.ts; the words: shared/certificate.ts). Hosted only.
//
// Public (no sign-in), by an id nobody can guess, limited per IP, never in a search engine:
//   GET  /api/certificates/<id>             what the certificate says, as JSON (no account, no email)
//   GET  /api/certificates/<id>/file        the same as certificate.txt
//   GET  /certificate, /certificate/<id>    the page that shows it, and the box to check another (and /ar/...)
// The owner's, for one track (Downloads):
//   GET  /api/projects/:id/certificate      its newest certificate, or null
//   POST /api/projects/:id/certificate      one for the newest saved version, on today's plan; 409 before the first download
//   PUT  /api/projects/:id/certificate      { showName }: the maker's public name on this track's certificates
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Context, Hono } from 'hono';
import { certificateId, certificatePath, certificateSheet, certificateText, certificateWords, splitLangPath, type Certificate, type CertificateAnswer, type Lang } from '@shawarma/shared';
import type { AppEnv } from '../auth/context';
import type { Limiter } from '../auth/limits';
import { CheckUnavailableError, type CheckCaller } from '../check/client';
import type { Db } from '../db';
import { hostAllowed } from '../http/guard';
import { pageSecurityHeaders, type PolicyOptions } from '../http/securityHeaders';
import { t } from '../i18n';
import { shellHtml } from '../library/routes';
import type { ProjectStore } from '../projects/store';
import { issueCertificate, readCertificate, showMaker, trackCertificate, versionSeq } from './store';

const API = /^\/api\/certificates\/[A-Za-z0-9-]{12,24}(\/file)?$/;
/** Public API paths (no sign-in); the routes limit by IP. */
export const isPublicCertificateApi = (method: string, p: string): boolean => (method === 'GET' || method === 'HEAD') && API.test(p);

export interface CertificateRouteDeps {
  db: Db; store: ProjectStore; limiter: Limiter; now: () => Date;
  publicUrl: string;
  inspect: (code: string, who: CheckCaller) => Promise<{ sounds: string[] }>;
  appDist?: string | undefined;
  security: PolicyOptions;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The page's words before the app runs (and without it). */
function pageBody(c: CertificateAnswer | null, lang: Lang): string {
  const w = certificateWords(lang);
  if (!c) return `<main><h1>${esc(w.title)}</h1><p>${esc(t(lang, 'certificate.none'))}</p></main>`;
  if ('withdrawn' in c) return `<main><h1>${esc(w.title)}</h1><p>${esc(w.withdrawn)}</p></main>`;
  const s = certificateSheet(c, lang);
  const p = (x: string) => `<p>${esc(x)}</p>`;
  const h = (x: string) => `<h2>${esc(x)}</h2>`;
  return `<main><h1>${esc(w.title)}</h1><dl>${s.facts.map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd>`).join('')}</dl>`
    + `${h(w.use)}<ul>${s.use.map((u) => `<li><strong>${esc(u.label)}</strong> ${esc(u.text)}</li>`).join('')}</ul>${p(s.kept)}${p(s.own)}`
    + `${h(w.credit)}${p(s.credit)}${h(w.sounds)}${s.sounds.length ? `<ul>${s.sounds.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : p(w.noSounds)}`
    + `${h(w.ai)}${s.ai.map(p).join('')}${p(w.foot)}</main>`;
}

export function registerCertificates(app: Hono<AppEnv>, deps: CertificateRouteDeps): void {
  const { db, store } = deps;
  const byIp = deps.limiter.rate('songPage');
  const base = deps.publicUrl.replace(/\/+$/, '');
  const none = { error: 'There is no certificate with this number.', code: 'not_found' };
  const read = async (raw: string) => { const id = certificateId(raw); return id ? readCertificate(db, id) : null; };

  // ---- public ----------------------------------------------------------------------------------------------------
  app.get('/api/certificates/:id', byIp, async (c) => {
    c.header('Cache-Control', 'no-store');
    const got = await read(c.req.param('id'));
    return got ? c.json(got) : c.json(none, 404);
  });
  app.get('/api/certificates/:id/file', byIp, async (c) => {
    c.header('Cache-Control', 'no-store');
    const got = await read(c.req.param('id'));
    if (!got || 'withdrawn' in got) return c.json(none, 404);
    c.header('Content-Type', 'text/plain; charset=utf-8');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Content-Disposition', `attachment; filename="certificate-${got.id}.txt"`);
    return c.body(certificateText(got, base));
  });

  const shellFile = deps.appDist ? path.join(path.resolve(deps.appDist), 'index.html') : null;
  const host = new URL(base).host;
  const page = async (c: Context) => {
    if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, host)) return c.text('Forbidden host', 403);
    const { lang } = splitLangPath(new URL(c.req.url).pathname);
    const raw = c.req.param('id') ?? null;
    const asked = c.req.query('id');
    // the box without scripts sends ?id=; every way of writing an id leads to its one address
    if (raw === null && asked) return c.redirect(certificatePath(certificateId(asked) ?? 'none', lang), 302);
    const id = raw === null ? null : certificateId(raw);
    if (raw !== null && id && raw !== id) return c.redirect(certificatePath(id, lang), 302);
    const got = id ? await readCertificate(db, id) : null;
    const w = certificateWords(lang);
    const named = got && !('withdrawn' in got) ? got : null;
    const head = { title: `${named ? `${w.title}: ${named.track}` : w.title} · Shawarma`, description: w.about, url: null, ld: null };
    const body = raw === null ? `<main><h1>${esc(w.title)}</h1><p>${esc(w.about)}</p></main>` : pageBody(got, lang);
    const status = raw !== null && !got ? 404 : 200;
    c.header('X-Robots-Tag', 'noindex');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
    if (!shellFile) return c.html(body, status);
    const shell = await fs.readFile(shellFile, 'utf8');
    for (const [k, v] of Object.entries(pageSecurityHeaders(deps.security, shell, false))) c.header(k, v);
    return c.html(shellHtml(shell, head, body, lang, base), status);
  };
  for (const at of ['/certificate', '/certificate/:id', '/ar/certificate', '/ar/certificate/:id']) app.get(at, byIp, page);

  // ---- the owner's -----------------------------------------------------------------------------------------------
  type Mine = Certificate & { showName: boolean };
  const card = (certificate: Mine | null, versionSeq: number | null) => ({ certificate, current: certificate !== null && certificate.version === versionSeq });

  app.get('/api/projects/:id/certificate', async (c) => {
    const owner = c.get('user').id; const slug = c.req.param('id');
    const { id } = await store.info(owner, slug);
    return c.json(card(await trackCertificate(db, owner, id), versionSeq(await store.headVersionId(owner, slug))));
  });
  app.post('/api/projects/:id/certificate', async (c) => {
    const owner = c.get('user').id; const slug = c.req.param('id');
    const info = await store.info(owner, slug);
    const versionId = await store.headVersionId(owner, slug);
    // it is about files the person took: none yet, nothing to certify
    if (!versionId || !(await store.listExports(owner, slug)).length) return c.json({ error: 'Download the track first, then get its certificate.', code: 'certificate_no_file' }, 409);
    let sounds: string[];
    try { sounds = (await deps.inspect(await store.readVersion(owner, slug, versionId), { user: owner })).sounds; } catch (e) {
      if (!(e instanceof CheckUnavailableError)) throw e;
      return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
    }
    await issueCertificate(db, { ownerId: owner, projectId: info.id, versionId, track: info.name, sounds, now: deps.now() });
    return c.json(card(await trackCertificate(db, owner, info.id), versionSeq(versionId)));
  });
  app.put('/api/projects/:id/certificate', async (c) => {
    const owner = c.get('user').id; const slug = c.req.param('id');
    const { id } = await store.info(owner, slug);
    const show = ((await c.req.json().catch(() => null)) as { showName?: unknown } | null)?.showName;
    if (typeof show !== 'boolean') return c.json({ error: 'Invalid request.', code: 'bad_request' }, 400);
    await showMaker(db, owner, id, show);
    return c.json(card(await trackCertificate(db, owner, id), versionSeq(await store.headVersionId(owner, slug))));
  });
}
