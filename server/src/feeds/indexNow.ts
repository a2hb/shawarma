// IndexNow for the pages the machines publish: the daily track's page of each day, the library's pages and the loop packs,
// in both languages. A sweep (feeds/sweep.ts, every 5 minutes) compares what is public now with what was told last
// (a file in CACHE_DIR), so publishing never waits for it and needs no line in the machines' code: a page that came, one
// that changed and one that was taken off are each told once. A send that fails is tried again on the next two sweeps,
// three times in all, then left (the sitemaps still say it). The site's own pages: http/aiFiles.ts pingIndexNow.
import fs from 'node:fs/promises';
import path from 'node:path';
import { LANGS, localePath } from '@shawarma/shared';
import type { Queryable } from '../db';
import { publicDays } from '../daily/store';
import { INDEXNOW_ENDPOINT } from '../http/aiFiles';
import { publishedPacks, publishedPages } from '../library/store';

export const INDEXNOW_TRIES = 3;

export interface MachineNewsOptions { db: Queryable; publicUrl: string; key: string; stateFile: string; now: Date; endpoint?: string; fetch?: typeof fetch }
interface State { told: Record<string, string>; failed?: { what: string; tries: number } }

/** Every public page of the machines, by path (English), with the mark that changes when the page does. */
export async function machineUrls(db: Queryable, now: Date): Promise<Record<string, string>> {
  const days = await publicDays(db, now);
  const pages = await publishedPages(db);
  const packs = await publishedPacks(db);
  const out: Record<string, string> = {};
  if (days[0]) out['/daily'] = days[0];
  for (const d of days) out[`/daily/${d}`] = d;
  if (pages.length || packs.length) out['/library'] = [...pages, ...packs].map((p) => p.publishedAt).sort().pop()!;
  for (const p of pages) out[`/library/${p.id}`] = `${p.publishedAt}/${p.tracks}`;
  for (const p of packs) out[`/loops/${p.month}`] = p.publishedAt;
  return out;
}

export async function tellMachinePages(o: MachineNewsOptions): Promise<{ sent: number; skipped?: string }> {
  const base = new URL(o.publicUrl);
  if (base.protocol !== 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(base.hostname) || /\.(localhost|test)$/.test(base.hostname) && !o.fetch) return { sent: 0, skipped: 'not a public https address' };
  const state = await fs.readFile(o.stateFile, 'utf8').then((x) => JSON.parse(x) as State).catch((): State => ({ told: {} }));
  const now = await machineUrls(o.db, o.now);
  const changed = [...new Set([...Object.keys(now), ...Object.keys(state.told)])].filter((p) => now[p] !== state.told[p]).sort();
  if (!changed.length) return { sent: 0, skipped: 'nothing changed' };
  const urlList = changed.flatMap((p) => LANGS.map((l) => `${base.origin}${localePath(l, p)}`)).slice(0, 10_000);
  const keep = async (s: State) => {
    await fs.mkdir(path.dirname(o.stateFile), { recursive: true });
    const tmp = `${o.stateFile}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(s, null, 2));
    await fs.rename(tmp, o.stateFile);
  };
  let why = '';
  try {
    const res = await (o.fetch ?? fetch)(o.endpoint ?? INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: base.host, key: o.key, keyLocation: `${base.origin}/${o.key}.txt`, urlList }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status !== 200 && res.status !== 202) why = `IndexNow answered ${res.status}`;
  } catch (e) { why = (e as Error).message || 'no answer'; }
  if (!why) { await keep({ told: now }); return { sent: urlList.length }; }
  const what = changed.map((p) => `${p}=${now[p] ?? ''}`).join('\n');
  const tries = state.failed?.what === what ? state.failed.tries + 1 : 1;
  await keep(tries >= INDEXNOW_TRIES ? { told: now } : { told: state.told, failed: { what, tries } });
  return { sent: 0, skipped: tries >= INDEXNOW_TRIES ? `${why}; left after ${tries} tries` : why };
}
