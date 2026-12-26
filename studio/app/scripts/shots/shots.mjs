// Every screen of the site, the studio and the admin, at every size: a picture and measurements of each.
//   node scripts/shots/shots.mjs --run main                          all of it (long: see --list for the count)
//   node scripts/shots/shots.mjs --run fix --checkout ../../../other   another checkout (it needs its node_modules)
//   --screens home,app-*   --sizes 390x844,1440x900-dark   --langs en   --group studio   a part; added to the run's index
//   --missing              only the shots the run does not have yet (or that failed)
//   --compare main fix     what changed in the counts between two runs
//   --list                 the screens and sizes, then stops
// Shots go to <out>/<run>/<screen>[-ar]/<size>[-dark].jpg (the first view) and <size>.full-1.jpg … (a long page, whole)
// or <size>.end.jpg (a dialog scrolled to its end);
// <size>.json has the measurements and index.json the sum of them. Own servers, databases and ports (SHOTS_PORT, 9700).
import { chromium, webkit } from './browsers.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { measurePage } from './measure.mjs';
import { screens, seed } from './screens.mjs';
import { database, loadCheckout, startServers } from './servers.mjs';
import { LOOKS } from './sizes.mjs';
import { CHROME_ARGS, NotHere, openStage, settle } from './stage.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  run: { type: 'string' }, checkout: { type: 'string', default: HERE }, out: { type: 'string', default: process.env.SHOTS_OUT ?? path.join(HERE, 'studio/app/test-results/shots') },
  screens: { type: 'string' }, sizes: { type: 'string' }, langs: { type: 'string', default: 'en,ar' }, group: { type: 'string' }, workers: { type: 'string', default: '6' },
  missing: { type: 'boolean' }, compare: { type: 'boolean' }, list: { type: 'boolean' }, 'servers-up': { type: 'boolean' }, 'max-mb': { type: 'string', default: '1400' },
} });
// WebKit's JPEGs are twice the size of Chromium's at the same number
const QUALITY = { webkit: { view: 48, whole: 34 }, chromium: { view: 62, whole: 55 } };
const SLICE = 2400;
const base = Number(process.env.SHOTS_PORT ?? 9700);
const say = (m) => console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const matcher = (list) => { const res = list?.split(',').map((x) => new RegExp(`^${x.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`)); return (v) => !res || res.some((r) => r.test(v)); };

/** index.json from the shots' own files, so a part shot again later joins the run. */
function writeIndex(dir, info) {
  const shots = [];
  for (const screen of fs.readdirSync(dir).sort()) {
    if (!fs.statSync(path.join(dir, screen)).isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(dir, screen)).filter((x) => x.endsWith('.json')).sort()) { const { findings: _f, errors: _e, facts, ...rest } = readJson(path.join(dir, screen, f)); shots.push({ ...rest, layoutShift: facts?.layoutShift ?? null }); }
  }
  const sum = (list) => { const t = {}; for (const s of list) for (const [k, v] of Object.entries(s.counts ?? {})) { if (typeof v !== 'number') continue; t[k] ??= { problems: 0, shots: 0 }; t[k].problems += v; if (v) t[k].shots++; } return t; };
  const by = (key) => Object.fromEntries([...new Set(shots.map((s) => s[key]))].map((k) => [k, sum(shots.filter((s) => s[key] === k))]));
  const old = fs.existsSync(path.join(dir, 'index.json')) ? readJson(path.join(dir, 'index.json')) : {};
  const states = {}; for (const s of shots) states[s.state] = (states[s.state] ?? 0) + 1;
  const index = { ...old, ...info, states, totals: sum(shots), bySize: by('size'), byScreen: by('folder'), shots };
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index, null, 1));
  return index;
}

function compare(a, b) {
  const [x, y] = [a, b].map((r) => readJson(path.join(o.out, r, 'index.json')));
  const key = (s) => `${s.folder}/${s.look}`;
  const before = new Map(x.shots.map((s) => [key(s), s])), after = new Map(y.shots.map((s) => [key(s), s]));
  const changes = [];
  for (const [k, s] of after) {
    const p = before.get(k); if (!p) continue;
    const diff = {};
    for (const c of new Set([...Object.keys(p.counts ?? {}), ...Object.keys(s.counts ?? {})])) if ((p.counts?.[c] ?? 0) !== (s.counts?.[c] ?? 0)) diff[c] = [p.counts?.[c] ?? 0, s.counts?.[c] ?? 0];
    if (p.state !== s.state) diff.state = [p.state, s.state];
    if (Object.keys(diff).length) changes.push({ shot: k, ...diff });
  }
  const file = path.join(o.out, b, `compare-${a}.json`);
  fs.writeFileSync(file, JSON.stringify({ from: a, to: b, compared: [...after.keys()].filter((k) => before.has(k)).length, onlyBefore: [...before.keys()].filter((k) => !after.has(k)).length, onlyAfter: [...after.keys()].filter((k) => !before.has(k)), changes }, null, 1));
  const net = {};
  for (const c of changes) for (const [k, v] of Object.entries(c)) if (Array.isArray(v) && k !== 'state') { net[k] ??= { worse: 0, better: 0 }; if (v[1] > v[0]) net[k].worse += v[1] - v[0]; else net[k].better += v[0] - v[1]; }
  console.table(net); say(`${changes.length} shots with changed counts: ${file}`);
}

const VIEW_CSS = 'html,body,#root{height:auto!important;max-height:none!important;overflow:visible!important}'
  + '.landing,.song-page,.dev,.admin,.adm-main,.start-page,.app:has(.start-page){height:auto!important;max-height:none!important;overflow:visible!important;position:static!important}';

async function shoot(stage, screen, folder, look) {
  const { page } = stage;
  await settle(page);
  if (screen.full) {   // pictures that wait to be scrolled to
    await page.evaluate(async () => { const all = [document.scrollingElement, ...document.querySelectorAll('.landing, .song-page, .admin, .adm-main, .start-page')]; for (const el of all) { if (!el || el.scrollHeight <= el.clientHeight + 4) continue; for (let y = 0; y < el.scrollHeight; y += innerHeight) { el.scrollTop = y; await new Promise((r) => setTimeout(r, 30)); } el.scrollTop = 0; } });
    await page.waitForTimeout(100);
  }
  const measured = await page.evaluate(measurePage, { touch: look.touch });
  const file = path.join(folder, `${look.id}.jpg`);
  const jpg = (f, extra = {}) => page.screenshot({ path: f, type: 'jpeg', quality: QUALITY[look.engine].view, animations: 'disabled', caret: 'hide', timeout: 20_000, ...extra });
  await jpg(file);
  const files = [path.basename(file)];
  if (screen.full) {
    await page.addStyleTag({ content: VIEW_CSS }).catch(() => {});
    const height = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight));
    if (height > look.height * 1.05) {
      for (let y = 0, i = 1; y < height && i <= 12; y += SLICE, i++) {
        const f = path.join(folder, `${look.id}.full-${i}.jpg`);
        await jpg(f, { quality: QUALITY[look.engine].whole, fullPage: true, clip: { x: 0, y, width: look.width, height: Math.min(SLICE, height - y) }, scale: 'css' });
        files.push(path.basename(f));
      }
    }
  }
  else {   // a dialog or sheet longer than its box: its end too
    const more = await page.evaluate(() => {
      const box = [...document.querySelectorAll('[role=dialog], .account-panel, .phone-sheet')].filter((e) => e.getClientRects().length).at(-1);
      const el = box && [box, ...box.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 24 && e.clientHeight > 80).sort((a, b) => b.clientHeight - a.clientHeight)[0];
      if (el) el.scrollTop = el.scrollHeight;
      return Boolean(el);
    });
    if (more) { await page.waitForTimeout(150); const f = path.join(folder, `${look.id}.end.jpg`); await jpg(f); files.push(path.basename(f)); }
  }
  return { ...measured, files };
}

async function one({ browser, job, target, db, dir }) {
  const { screen, lang, look } = job;
  const name = lang === 'ar' ? `${screen.id}-ar` : screen.id;
  const folder = path.join(dir, name);
  fs.mkdirSync(folder, { recursive: true });
  for (const f of fs.readdirSync(folder)) if (f.startsWith(`${look.id}.`)) fs.unlinkSync(path.join(folder, f));
  const row = { folder: name, screen: screen.id, group: screen.group, lang, look: look.id, size: look.size, theme: look.theme, engine: look.engine };
  const started = Date.now();
  let stage; let timer;
  try {
    stage = await openStage({ browser, look: screen.userAgent ? { ...look, userAgent: screen.userAgent } : look, lang, target, db });
    const work = (async () => {
      try { await screen.open(stage); row.state = 'ok'; } catch (e) {
        if (e instanceof NotHere) { row.state = 'not-here'; row.reason = e.message; return; }
        row.state = 'not-reached'; row.reason = String(e.message).replace(/\x1b\[\d+m/g, '').slice(0, 400);
      }
      row.url = stage.page.url().replace(target.env.prodUrl, '');
      Object.assign(row, await shoot(stage, screen, folder, look));
    })();
    work.catch(() => {});
    await Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error('took over 90 s')), 90_000); })]);
  } catch (e) { row.state = 'failed'; row.reason = String(e.message).slice(0, 400); } finally { clearTimeout(timer); }
  if (row.state !== 'not-here') {
    row.errors = stage?.errors ?? [];
    row.counts = { ...row.counts, consoleErrors: row.errors.filter((e) => e.kind === 'console' || e.kind === 'exception').length, layoutShift: (row.facts?.layoutShift ?? 0) > 0.1 ? 1 : 0 };
    if (row.facts?.layoutShift == null) row.counts.layoutShift = null;
  }
  row.ms = Date.now() - started;
  await stage?.close().catch(() => {});
  fs.writeFileSync(path.join(folder, `${look.id}.json`), JSON.stringify(row, null, 1));
  return row;
}

async function main() {
  if (o.compare) return compare(positionals[0], positionals[1]);
  const checkout = path.resolve(o.checkout);
  const target = await loadCheckout(checkout, base);
  const langs = o.langs.split(','), okScreen = matcher(o.screens), okSize = matcher(o.sizes), okGroup = matcher(o.group);
  const list = screens(target).filter((s) => okScreen(s.id) && okGroup(s.group));
  let jobs = list.flatMap((screen) => screen.langs.filter((l) => langs.includes(l)).flatMap((lang) => LOOKS.filter((k) => okSize(k.id) && (lang === 'en' || !screen.arSizes || screen.arSizes.includes(k.id))).map((look) => ({ screen, lang, look }))));
  // the admin first: its lists show every account made so far, and each later shot makes one
  jobs.sort((a, b) => Number(b.screen.group === 'admin') - Number(a.screen.group === 'admin'));
  if (o.list) { for (const s of list) console.log(`${s.group.padEnd(9)} ${s.id}  (${s.langs.join(', ')})`); console.log(`${LOOKS.length} looks: ${LOOKS.map((l) => l.id).join(' ')}\n${jobs.length} shots`); return; }
  if (!o.run) throw new Error('--run <name> is needed');
  const dir = path.join(path.resolve(o.out), o.run);
  fs.mkdirSync(dir, { recursive: true });
  if (o.missing) jobs = jobs.filter(({ screen, lang, look }) => { const f = path.join(dir, lang === 'ar' ? `${screen.id}-ar` : screen.id, `${look.id}.json`); return !fs.existsSync(f) || ['failed', 'not-reached'].includes(readJson(f).state); });
  say(`${jobs.length} shots of ${checkout} into ${dir}`);
  const servers = o['servers-up'] ? { stop: async () => {} } : await startServers(target, path.join(dir, 'logs'));
  const db = database(target);
  let tidy;
  const end = async () => { clearInterval(tidy); await db.end().catch(() => {}); await servers.stop(); };
  let stopping = false;
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopping = true; });
  const { execFileSync } = await import('node:child_process');
  const commit = execFileSync('git', ['-C', checkout, 'rev-parse', '--short=8', 'HEAD']).toString().trim();
  const begun = Date.now();
  try {
    // every shot is a new person from one address: the sign-up limits are cleared as they fill (our own database)
    tidy = setInterval(() => { db.sql('delete from rate_limits').catch(() => {}); }, 1500);
    const first = await chromium.launch({ args: CHROME_ARGS });
    const s = await openStage({ browser: first, look: LOOKS.find((l) => l.id === '1440x900'), lang: 'en', target, db });
    await seed(s, say);
    await first.close();
    // each engine has its own queue; a worker takes from the longer one, and starts a fresh browser now and then
    const queue = { webkit: jobs.filter((j) => j.look.engine === 'webkit'), chromium: jobs.filter((j) => j.look.engine === 'chromium') };
    let done = 0; let bytes = 0; const bad = [];
    const sizeOf = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? sizeOf(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
    bytes = sizeOf(dir);
    const worker = async (n) => {
      const engine = n % 5 < 3 ? 'webkit' : 'chromium';
      const open = {}; let used = 0;
      const get = async (e) => { open[e] ??= await (e === 'webkit' ? webkit.launch() : chromium.launch({ args: CHROME_ARGS })); return open[e]; };
      const shut = async () => { for (const k of Object.keys(open)) { await open[k].close().catch(() => {}); delete open[k]; } };
      for (;;) {
        const e = queue[engine].length ? engine : engine === 'webkit' ? 'chromium' : 'webkit';
        const job = queue[e].shift();
        if (!job || stopping) break;
        if (bytes > Number(o['max-mb']) * 1e6) { say(`stopped at ${o['max-mb']} MB`); stopping = true; break; }
        // (each start of WebKit leaks memory in macOS's audio service: seldom, and never only for one failed shot)
        if (++used % 200 === 0) await shut();
        let row = await one({ browser: await get(e), job, target, db, dir }).catch((err) => ({ state: 'failed', reason: err.message }));
        if (['failed', 'not-reached'].includes(row.state)) { if (open[e]?.isConnected() === false) await shut(); row = await one({ browser: await get(e), job, target, db, dir }).catch((err) => ({ state: 'failed', reason: err.message })); }
        const name = `${job.screen.id}${job.lang === 'ar' ? '-ar' : ''}/${job.look.id}`;
        if (['failed', 'not-reached'].includes(row.state)) { bad.push(name); say(`  ${row.state} ${name}: ${row.reason.split('\n')[0].slice(0, 160)}`); }
        for (const f of row.files ?? []) bytes += fs.statSync(path.join(dir, row.folder, f)).size;
        if (++done % 100 === 0) say(`${done}/${jobs.length}, ${Math.round(bytes / 1e6)} MB, ${bad.length} not reached, ${Math.round((Date.now() - begun) / 60000)} min`);
      }
      await shut();
    };
    await Promise.all(Array.from({ length: Number(o.workers) }, (_, n) => worker(n)));
    const index = writeIndex(dir, { run: o.run, commit, checkout, updatedAt: new Date().toISOString() });
    say(`${done} shots in ${Math.round((Date.now() - begun) / 1000)} s, ${Math.round(sizeOf(dir) / 1e6)} MB; states ${JSON.stringify(index.states)}`);
    console.table(index.totals);
  } finally { await end(); }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
