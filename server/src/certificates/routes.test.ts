// The certificate's page, its JSON and its text file for anyone; and the owner's card in Downloads.
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { LEGAL_VERSIONS, RIGHTS_TERMS } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { tempDir } from '../testing/tmp';
import { useKit } from '../testkit';
import { isPublicCertificateApi } from './routes';

const kit = useKit();
let oidc: DevOidc;
let dist: string;
beforeAll(async () => {
  oidc = await startTestOidc();
  dist = await tempDir('certificate-dist-');
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><html lang="en"><head><title>Shawarma</title></head><body><div id="root"></div></body></html>');
  await fs.writeFile(path.join(dist, 'runtime.html'), '<!doctype html><title>runtime</title>');
});
afterAll(async () => { await oidc?.close(); await fs.rm(dist, { recursive: true, force: true }); });

const boot = (limits = false) => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: limits ? undefined : null }, { appDist: dist, inspectTrack: async () => ({ sounds: ['bd'] }) }));
type App = ReturnType<typeof boot>;
const get = (app: App, p: string, headers: Record<string, string> = {}) => app.request(p, { headers });

test('from Downloads to the public page: only after a download, one per version, no private word anywhere', async () => {
  const app = boot();
  const { cookie } = await signIn(app, { email: 'cert-owner@example.test' });
  const as = { cookie, ...ORIGIN, 'content-type': 'application/json' };
  const send = (method: string, p: string, body: unknown = {}) => app.request(p, { method, headers: as, body: JSON.stringify(body) });
  const owner = (await kit().db.query<{ id: string }>(`select id from users where email = 'cert-owner@example.test'`)).rows[0].id;
  await kit().db.query(`update users set nickname = 'Nora Beats' where id = $1`, [owner]);
  const slug = (await kit().store.create(owner, 'Night <b>drive</b>', 's("bd")')).id;
  const at = `/api/projects/${slug}/certificate`;
  expect(await (await get(app, at, as)).json()).toEqual({ certificate: null, current: false });
  const early = await send('POST', at);
  expect([early.status, (await early.json() as { code: string }).code]).toEqual([409, 'certificate_no_file']);

  const file = await kit().store.exportPath(owner, slug, 'night.mp3');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, 'x');
  const made = await (await send('POST', at)).json() as { certificate: { id: string; tier: string; showName: boolean }; current: boolean };
  expect(made).toMatchObject({ current: true, certificate: { tier: 'free', showName: false } });
  const { id } = made.certificate;
  expect(((await (await send('POST', at)).json()) as typeof made).certificate.id).toBe(id);

  // anyone: no cookie
  const json = await get(app, `/api/certificates/${id.toLowerCase()}`);
  expect(json.headers.get('cache-control')).toBe('no-store');
  expect(await json.json()).toMatchObject({ id, tier: 'free', terms: LEGAL_VERSIONS.terms, maker: null });
  const page = await get(app, `/certificate/${id}`);
  const html = await page.text();
  expect(page.status).toBe(200);
  expect(page.headers.get('x-robots-tag')).toBe('noindex');
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html).toContain('Night &lt;b&gt;drive&lt;/b&gt;');
  expect(html).not.toContain('<b>drive</b>');
  expect(html).toContain('an AI model writes the notes');
  const text = await get(app, `/api/certificates/${id}/file`);
  expect(text.headers.get('content-disposition')).toBe(`attachment; filename="certificate-${id}.txt"`);
  const words = html + await text.text();
  for (const s of ['cert-owner', 'Nora Beats', owner, slug]) expect(words).not.toContain(s);
  const ar = await (await get(app, `/ar/certificate/${id}`)).text();
  expect(ar).toContain('dir="rtl"');
  expect(ar).toContain(RIGHTS_TERMS.free.ar.text);

  // the maker shows the public name, and takes it off again
  expect((await send('PUT', at, { showName: 'yes' })).status).toBe(400);
  await send('PUT', at, { showName: true });
  expect(await (await get(app, `/certificate/${id}`)).text()).toContain('Nora Beats');
  await send('PUT', at, { showName: false });
  expect(await (await get(app, `/certificate/${id}`)).text()).not.toContain('Nora Beats');

  // another person's track has no card for me
  const { cookie: other } = await signIn(app, { email: 'cert-other@example.test' });
  expect((await get(app, at, { cookie: other })).status).toBe(404);
  expect((await get(app, at)).status).toBe(401);
});

test('the box: every way of writing a number leads to its one address; an unknown one is a 404 that says so', async () => {
  const app = boot();
  const box = await get(app, '/certificate');
  expect(box.status).toBe(200);
  expect(await box.text()).toContain('Every certificate has a number');
  expect((await get(app, '/ar/certificate?id=7kqm%202xrt%209wpb')).headers.get('location')).toBe('/ar/certificate/SH-7KQM-2XRT-9WPB');
  expect((await get(app, '/certificate/sh7kqm2xrt9wpb')).headers.get('location')).toBe('/certificate/SH-7KQM-2XRT-9WPB');
  for (const id of ['SH-7KQM-2XRT-9WPB', 'none']) {
    const r = await get(app, `/certificate/${id}`);
    expect(r.status, id).toBe(404);
    expect(await r.text()).toContain('There is no certificate with this number.');
  }
  expect((await get(app, '/api/certificates/SH-7KQM-2XRT-9WPB')).status).toBe(404);
  expect(isPublicCertificateApi('POST', '/api/certificates/SH-7KQM-2XRT-9WPB')).toBe(false);
  expect(isPublicCertificateApi('GET', '/api/certificates/../me')).toBe(false);
});
