// What the machines have on the public site (presence.ts): when the database cannot answer, nothing is linked and
// robots.txt, llms.txt and the "What you can make" page still answer (never a 5xx because of it); said in the log once.
import { Hono } from 'hono';
import { afterEach, expect, test, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { registerAiFiles } from '../http/aiFiles';
import { registerAppStatic } from '../http/appStatic';
import { log } from '../log';
import { cachedMachinePages, filterLlms, filterMachineLinks, filterRobots } from './presence';

afterEach(() => vi.restoreAllMocks());
const down = { query: async () => { throw new Error('connect ECONNREFUSED'); } } as never;

test('the database down: nothing is linked, never thrown, said once until it answers again', async () => {
  const warn = vi.spyOn(log, 'warn');
  const pages = cachedMachinePages(down, () => new Date(), 0);
  expect(await pages()).toEqual({ daily: false, library: false });
  expect(await pages()).toEqual({ daily: false, library: false });
  expect(warn).toHaveBeenCalledTimes(1);
});

test('robots.txt, llms.txt and the "What you can make" page answer 200 with the database down, without the machines\' lines', async () => {
  const dist = await fs.mkdtemp(path.join(os.tmpdir(), 'presence-dist-'));
  try {
    await fs.writeFile(path.join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /\n\nSitemap: http://x/sitemap.xml\nSitemap: http://x/daily/sitemap.xml\nSitemap: http://x/library/sitemap.xml\n');
    await fs.writeFile(path.join(dist, 'llms.txt'), '# S\n- [Daily track](http://x/daily.md): a.\n- [Library](http://x/library.md): b.\n- [Pricing](http://x/pricing.md): c.\n');
    await fs.mkdir(path.join(dist, 'site', 'make'), { recursive: true });
    await fs.writeFile(path.join(dist, 'site', 'make', 'index.html'), '<html><body><p class="ld-list-daily" data-machine="daily"><a href="/daily">D</a></p><p class="ld-list-daily" data-machine="library"><a href="/library">L</a></p><p>rest</p></body></html>');
    vi.spyOn(log, 'warn').mockImplementation(() => {});
    const pages = cachedMachinePages(down, () => new Date());
    const app = new Hono();
    registerAiFiles(app, { distDir: dist, indexNowKey: null, machineFilter: async (f, text) => (f === 'robots' ? filterRobots : filterLlms)(text, await pages()) });
    registerAppStatic(app, dist, { machineLinks: async (html) => filterMachineLinks(html, await pages()) });
    const robots = await app.request('/robots.txt');
    expect(robots.status).toBe(200);
    expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n\nSitemap: http://x/sitemap.xml\n');
    const llms = await app.request('/llms.txt');
    expect(llms.status).toBe(200);
    expect(await llms.text()).toBe('# S\n- [Pricing](http://x/pricing.md): c.\n');
    const make = await app.request('/make');
    expect(make.status).toBe(200);
    expect(await make.text()).toBe('<html><body><p>rest</p></body></html>');
  } finally { await fs.rm(dist, { recursive: true, force: true }); }
});

test('a footer link to a page that does not exist goes with its list item; the others stay', () => {
  const html = '<ul><li><a href="/make">a</a></li><li data-machine="daily"><a href="/daily">b</a></li><li data-machine="library"><a href="/library">c</a></li></ul>';
  expect(filterMachineLinks(html, { daily: true, library: false })).toBe('<ul><li><a href="/make">a</a></li><li data-machine="daily"><a href="/daily">b</a></li></ul>');
  expect(filterMachineLinks(html, { daily: true, library: true })).toBe(html);
});
