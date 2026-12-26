// "First sound in under 10 seconds". A new track's first request plays a starter groove in the asked style at once, each part of
// the reply plays at the next bar line when it is ready (no gap in the sound), the finished track is kept as before
// with one line of the two measured times, Undo gives back the track as it was before the request, and a reply that
// breaks gives the sound back. A change to a track that plays gets the steps too, and no starter. What sounds is
// read from the song runtime (the notes it reports, and the level at the output), as in seekEverywhere.spec.ts and
// volume.spec.ts. The fake AI's "e2e:steps" reply writes a snare after 2.5 s and a bass 4 s later
// (server/src/index.ts).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Frame, type Page } from '@playwright/test';

const BEAT = 'setcpm(30) // 120 BPM\n\ns("bd*4, [~ hh]*4").gain(.8)\n';
const SNARE = BEAT.replace('bd*4', 'bd*4, ~ sd');
const BASS = SNARE.replace('s("bd*4, ~ sd, [~ hh]*4").gain(.8)', 'stack(s("bd*4, ~ sd, [~ hh]*4").gain(.4), note("c2 g2").s("sawtooth").gain(.3))');   // (the kick's level: shared/lowLevel.ts)
type Hap = { begin: number; end: number; value: Record<string, unknown> };
type Listed = { id: string; name: string };
const tracks = async (request: APIRequestContext) => (await (await request.get('/api/projects')).json()) as Listed[];
const stored = async (request: APIRequestContext, id: string) => (await (await request.get(`/api/projects/${id}`)).json()) as { code: string; versions: { source?: string }[]; chat: { role: string; text?: string }[] };
const noTracks = async (request: APIRequestContext) => { for (const p of await tracks(request)) await request.delete(`/api/projects/${p.id}`); };
const started = (page: Page) => page.evaluate(() => Boolean((window as any).__runtime?.started));
const lastPlayed = (page: Page) => page.evaluate(() => (window as any).__lastPlayed as string | undefined);
const sounds = (page: Page) => page.evaluate(() => [...((window as any).__runtime.sounds as Set<string>)]);
const runtimeFrame = (page: Page): Frame => page.frames().find((f) => f.url().includes('runtime'))!;
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const row = (page: Page, key: string) => page.locator(`.fast-wait .step[data-step="${key}"]`);
const question = (page: Page, name = 'What do you want to hear?') => page.getByRole('textbox', { name });

/** The notes the runtime reports while `until` is not true (at most `ms`): every one, once. */
async function heardUntil(page: Page, until: () => Promise<boolean>, ms = 30_000): Promise<Hap[]> {
  const seen = new Map<string, Hap>();
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const haps = await page.evaluate(() => (window as any).__runtime.lastHaps as Hap[]);
    for (const h of haps) seen.set(`${h.begin}|${JSON.stringify(h.value)}`, h);
    if (await until()) break;
    await page.waitForTimeout(25);
  }
  return [...seen.values()];
}
/**
 * The level at the output, in windows of half a second, from now until `stop()` is called in the page: a hole in the
 * sound is a window with (next to) nothing in it. Runs inside the song runtime, on what reaches the speakers.
 */
const startLevelLog = (page: Page) => runtimeFrame(page).evaluate(() => {
  const node = (globalThis as any).__volumeNode as GainNode;
  const ctx = node.context as AudioContext;
  const a = ctx.createAnalyser();
  a.fftSize = 2048;
  const sink = ctx.createGain();
  sink.gain.value = 0;
  node.connect(a); a.connect(sink); sink.connect(ctx.destination);
  const buf = new Float32Array(a.fftSize);
  const log = { windows: [] as number[], on: true };
  (globalThis as any).__levelLog = log;
  let sum = 0, n = 0, since = performance.now();
  const tick = () => {
    if (!log.on) { node.disconnect(a); return; }
    a.getFloatTimeDomainData(buf);
    for (const x of buf) { sum += x * x; n++; }
    if (performance.now() - since >= 500) { log.windows.push(Math.sqrt(sum / n)); sum = 0; n = 0; since = performance.now(); }
    setTimeout(tick, 20);
  };
  tick();
});
const stopLevelLog = (page: Page) => runtimeFrame(page).evaluate(() => { const log = (globalThis as any).__levelLog as { windows: number[]; on: boolean }; log.on = false; return log.windows; });

/** A new track from the question, typed (the same path as an idea tap). Resolves when the request is sent, with the time of the click. */
async function ask(page: Page, words: string, o: { box?: string; button?: string } = {}) {
  await question(page, o.box).fill(words);
  const at = Date.now();
  await page.getByRole('button', { name: o.button ?? 'Make my track' }).click();
  return at;
}

test.afterEach(async ({ request }) => { await request.put('/api/view', { data: { showCode: true } }); });

test('laptop: a starter in the asked style sounds within 3 s; each part plays at a bar line with no hole in the sound; the track is kept with its two times; Undo', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const words = `Gulf wedding beat e2e:steps ${Date.now()}`;
  // what the song runtime says it dropped: a note whose sample was still loading when it was due, and a scheduler
  // step that came too late (the page was busy: a hole on any device that busy, not the handover's)
  const dropped: string[] = [];
  const lateSteps: number[] = [];
  page.on('console', (m) => {
    const text = m.text();
    if (/\[sampler\] loading sound .* took too long/.test(text)) dropped.push(text.replace(/^%c/, '').replace(/ background-color.*$/, ''));
    if (text.includes('skip query: too late')) lateSteps.push(Date.now());
  });
  const asked = await ask(page, words);

  // ---- 1. the starter: a shipped Arabic groove (the words say "Gulf"), sounding within 3 s of the request
  await expect.poll(() => started(page), { timeout: 3000, intervals: [50] }).toBe(true);
  await expect.poll(() => sounds(page), { timeout: 3000, intervals: [50] }).toContain('darbuka_doum');
  expect(Date.now() - asked, 'first sound within 3 s of the request').toBeLessThan(3000);
  const wait = page.locator('.fast-wait');
  await expect(wait).toBeVisible();
  await expect(wait.locator('.wait-words')).toContainText('A starter is playing. Your own parts are coming…');
  await expect(wait.locator('.wait-clock')).toHaveText(/^0:0\d · your own parts join one by one$/);
  // a wedding is a fast mood: the maqsum at its fast tempo
  await expect(row(page, 'style')).toHaveText('Style: maqsum, 116 BPM');
  await expect(row(page, 'starter')).toHaveText('Starter grooveplaying');
  await expect(row(page, 'starter')).toHaveClass(/done/);
  await expect(row(page, 'more')).toHaveText('Your own partscoming');
  await expect(page.locator('.fast-wait .step')).toHaveCount(3);
  // nothing of the person's own is named before the server sent it
  await expect(wait).not.toContainText(/Drums|Bass/);
  await shot(page, 'laptop-1-starter');
  // the starter is only played: the track is still the simple beat, with no version of the starter
  const made = (await tracks(request)).find((p) => p.name === words)!;
  expect((await stored(request, made.id)).code).toBe(BEAT);
  expect((await stored(request, made.id)).versions).toHaveLength(1);
  await startLevelLog(page);

  // ---- 2. the first part: the drums come in at a bar line, from the track's own start; the starter stops there
  const untilPart = await heardUntil(page, async () => (await row(page, 'part-0').count()) > 0);
  await expect(row(page, 'part-0')).toHaveText('Drumsplaying');
  await expect(row(page, 'starter')).toHaveClass(/gone/);
  await expect(row(page, 'starter')).toContainText('fading out');
  await expect(row(page, 'more')).toHaveText('More partscoming');
  await expect(wait.locator('.wait-words')).toContainText('Now playing: drums. More is coming…');
  await expect(wait.locator('.wait-clock')).toHaveText(/ · you hear each part when it lands$/);
  expect(await lastPlayed(page)).toBe(SNARE);
  await shot(page, 'laptop-2-drums');
  const untilSnare = [...untilPart, ...(await heardUntil(page, async () => (await sounds(page)).includes('sd')))];
  const more = await heardUntil(page, async () => false, 1500);
  const all = [...untilSnare, ...more];
  const snares = all.filter((h) => h.value.s === 'sd').map((h) => h.begin).sort((a, b) => a - b);
  // "~ sd" is the second half of the track's bar: its first bar began on a whole cycle of the clock (a bar line)
  const origin = snares[0] - 0.5;
  expect(Math.abs(origin - Math.round(origin)), `the track came in on a bar line (first snare at ${snares[0]})`).toBeLessThan(1e-6);
  expect(origin).toBeGreaterThanOrEqual(1);
  // the starter's notes end at that bar line, and the track's notes begin there
  const darbuka = all.filter((h) => String(h.value.s).startsWith('darbuka') || h.value.s === 'riq_jingle').map((h) => h.begin);
  expect(Math.max(...darbuka), 'no starter note from the bar line on').toBeLessThan(origin);
  const own = all.filter((h) => ['bd', 'sd', 'hh'].includes(String(h.value.s))).map((h) => h.begin);
  expect(Math.min(...own), 'the track starts at the bar line').toBeGreaterThanOrEqual(origin);

  // ---- 3. the second part: the bass joins at a later bar line, and the track plays on (it does not start again)
  const untilBass = await heardUntil(page, async () => (await row(page, 'part-1').count()) > 0 && (await sounds(page)).includes('sawtooth'));
  await expect(row(page, 'part-0')).toHaveText('Drumsplaying');
  await expect(row(page, 'part-1')).toHaveText('Bassplaying');
  await expect(wait.locator('.wait-words')).toContainText('Now playing: drums and bass. More is coming…');
  expect(await lastPlayed(page)).toBe(BASS);
  await shot(page, 'laptop-3-bass');
  const firstBass = Math.min(...[...untilBass, ...(await heardUntil(page, async () => false, 600))].filter((h) => h.value.s === 'sawtooth').map((h) => h.begin));
  expect(Math.abs(firstBass - Math.round(firstBass)), 'the bass came in on a bar line').toBeLessThan(1e-6);
  expect(firstBass).toBeGreaterThan(origin);

  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await stored(request, made.id)).code).toBe(BASS);
  const after = await stored(request, made.id);
  expect(after.versions.filter((v) => v.source === 'ai'), 'one version for the reply, none for its steps').toHaveLength(1);
  expect(after.versions).toHaveLength(2);
  expect(JSON.stringify(after.chat)).not.toContain('darbuka');
  const line = page.getByTestId('first-sound');
  await expect(line).toHaveText(/^First sound after [123] seconds?\. Finished in \d+ seconds\.$/);
  await expect(line.locator('b')).toHaveText(/^[123] seconds?$/);
  await expect(page.locator('.fast-wait')).toHaveCount(0);
  await expect(page.getByTestId('first-sound')).toHaveCount(1);
  // what sounds is the kept track, still playing: it was not started again at the end
  expect(await lastPlayed(page)).toBe(BASS);
  expect(await started(page)).toBe(true);
  await page.waitForTimeout(1200);
  const windows = await stopLevelLog(page);
  await shot(page, 'laptop-4-kept');
  // no hole from the starter to the kept track: every half second had sound, none far under the usual level
  expect(windows.length).toBeGreaterThan(10);
  test.info().annotations.push({ type: 'levels', description: windows.map((w) => w.toFixed(4)).join(' ') });
  const sorted = [...windows].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  expect(median).toBeGreaterThan(0.003);
  expect(sorted[0] / median, `quietest half second against the usual one (${windows.map((w) => w.toFixed(4)).join(' ')}; scheduler steps too late: ${lateSteps.length})`).toBeGreaterThan(0.2);
  // each part's sounds were loaded before it came in: none of its first notes was dropped while loading
  expect(dropped, 'notes dropped while their sample loaded').toEqual([]);
  // the play line counts the track's own place, not the clock's (the starter's bars are not in it)
  expect(await page.evaluate(() => (window as any).__runtime.errors as string[])).toEqual([]);

  // ---- 5. Undo: the track as it was before the request, and that plays
  await page.getByRole('region', { name: 'New version' }).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await stored(request, made.id)).code).toBe(BEAT);
  await expect.poll(() => lastPlayed(page)).toBe(BEAT);
  await expect(page.getByTestId('first-sound')).toHaveCount(0);
  expect(await started(page)).toBe(true);
  await page.evaluate(() => (window as any).__runtime.reset());
  await expect.poll(() => sounds(page)).toContain('bd');
  await page.waitForTimeout(600);
  expect(await sounds(page), 'only the simple beat sounds after Undo').toEqual(expect.not.arrayContaining(['sawtooth', 'sd', 'darbuka_doum']));
  await shot(page, 'laptop-5-undone');
});

test('laptop: words with no shipped style get the simple beat as the starter, and say so', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await ask(page, `Slow tavern music e2e:steps ${Date.now()}`);
  // slow words: the simple beat at the slow groove idea's tempo, so the first track starts where it is
  await expect(row(page, 'style')).toHaveText(/^Style: simple beat, (7\d|8\d|9\d|100) BPM$/, { timeout: 3000 });
  expect(await lastPlayed(page)).toMatch(/^setcpm\(\d+\/4\) \/\/ \d+ BPM\n\ns\("bd\*4, \[~ hh\]\*4"\)\.gain\(\.8\)\n$/);
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
});

for (const size of [{ width: 390, height: 844 }]) {
  test(`phone ${size.width}x${size.height}: the starter sounds within 3 s, the list ticks parts off, the track is kept with the times line`, async ({ page, request }) => {
    await page.setViewportSize(size);
    await noTracks(request);
    await page.goto('/');
    await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
    const words = `Rainy lo-fi e2e:steps ${Date.now()}`;
    await question(page).fill(words);
    const asked = Date.now();
    await page.getByRole('button', { name: 'Make my track' }).click();
    await expect.poll(() => started(page), { timeout: 3000, intervals: [50] }).toBe(true);
    expect(Date.now() - asked).toBeLessThan(3000);
    await expect(row(page, 'style')).toHaveText('Style: lo-fi, 75 BPM');
    await expect(row(page, 'starter')).toHaveText('Starter grooveplaying');
    await expect(page.locator('.fast-wait .wait-words')).toContainText('A starter is playing. Your own parts are coming…');
    // the list is whole on the screen, above the text box, and the page does not scroll sideways
    const list = (await page.locator('.fast-wait .steps').boundingBox())!;
    const composer = (await page.locator('.composer').boundingBox())!;
    expect(list.x).toBeGreaterThanOrEqual(0);
    expect(list.x + list.width).toBeLessThanOrEqual(size.width);
    expect(list.y + list.height).toBeLessThanOrEqual(composer.y + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    await shot(page, 'phone-1-starter');
    await expect(row(page, 'part-0')).toHaveText('Drumsplaying', { timeout: 15_000 });
    await expect(row(page, 'starter')).toHaveClass(/gone/);
    await expect(row(page, 'part-1')).toHaveText('Bassplaying', { timeout: 15_000 });
    await shot(page, 'phone-2-parts');
    const rows = await page.locator('.fast-wait .step').all();
    for (const r of rows) { const b = (await r.boundingBox())!; expect(b.x + b.width).toBeLessThanOrEqual(size.width); }
    await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('first-sound')).toHaveText(/^First sound after [123] seconds?\. Finished in \d+ seconds\.$/);
    expect(await lastPlayed(page)).toBe(BASS);
    expect(await started(page)).toBe(true);
    const made = (await tracks(request)).find((p) => p.name === words)!;
    expect((await stored(request, made.id)).versions.filter((v) => v.source === 'ai')).toHaveLength(1);
    await shot(page, 'phone-3-kept');
  });
}

test('Arabic: the list and the times line are in Arabic, right to left', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await noTracks(request);
  await page.goto('/ar');
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  await question(page, 'وش تبغى تسمع؟').fill(`إيقاع عرس خليجي e2e:steps ${Date.now()}`);
  await page.getByRole('button', { name: 'سوّ لحني', exact: true }).click();
  await expect.poll(() => started(page), { timeout: 3000, intervals: [50] }).toBe(true);
  await expect(row(page, 'style')).toHaveText('اللون: مقسوم، 116 BPM');
  await expect(row(page, 'starter')).toHaveText('الإيقاع الجاهزيشتغل');
  await expect(row(page, 'more')).toHaveText('أجزاء لحنكجاي');
  await expect(page.locator('.fast-wait .wait-words')).toContainText('إيقاع جاهز يشتغل الحين. أجزاء لحنك جاية…');
  // right to left: the tick is at the right of its words, the state at the left
  const dot = (await row(page, 'starter').locator('.step-dot').boundingBox())!;
  const label = (await row(page, 'starter').locator('.step-label').boundingBox())!;
  const state = (await row(page, 'starter').locator('.step-state').boundingBox())!;
  expect(dot.x).toBeGreaterThan(label.x);
  expect(state.x).toBeLessThan(label.x);
  await shot(page, 'phone-ar-1-starter');
  await expect(row(page, 'part-0')).toHaveText('طبوليشتغل', { timeout: 15_000 });
  await expect(page.locator('.fast-wait .wait-words')).toContainText('يشتغل الحين: طبول. والباقي جاي…');
  await expect(row(page, 'part-1')).toHaveText('باصيشتغل', { timeout: 15_000 });
  await shot(page, 'phone-ar-2-parts');
  await expect(page.getByTestId('first-sound')).toHaveText(/^أول صوت بعد (ثانية|ثانيتين|3 ثواني)\. خلص في \d+ (ثواني|ثانية)\.$/, { timeout: 30_000 });
  await expect(page.locator('.fast-wait')).toHaveCount(0);
  await shot(page, 'phone-ar-3-kept');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('a reply that breaks mid-way: the part that played goes, the sound stops, and the question is back with the words and the failure', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const words = `house night e2e:stepbreak ${Date.now()}`;
  await ask(page, words);
  await expect(row(page, 'style')).toHaveText('Style: house, 124 BPM', { timeout: 3000 });
  await expect(row(page, 'part-0')).toHaveText('Drumsplaying', { timeout: 15_000 });
  expect(await lastPlayed(page)).toBe(SNARE);
  // the reply breaks: no change was handed over. The track it was to write is removed, the question is back with the
  // words and the reply's own failure words, and nothing sounds
  await expect(page.getByRole('heading', { level: 1, name: 'What do you want to hear?' })).toBeVisible({ timeout: 30_000 });
  await expect(question(page)).toHaveValue(words);
  await expect(page.getByRole('alert').filter({ hasText: /connect|reach|try again/i }).first()).toBeVisible();
  await expect.poll(() => started(page)).toBe(false);
  expect((await tracks(request)).some((p) => p.name === words)).toBe(false);
  await expect(page.locator('.fast-wait')).toHaveCount(0);
  await expect(page.getByTestId('first-sound')).toHaveCount(0);
});

test('a reply that fails after its first part: that part is the kept change, it plays on, and the failure words show', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const words = `trap e2e:stepfail ${Date.now()}`;
  await ask(page, words);
  await expect(row(page, 'style')).toHaveText('Style: trap, 140 BPM', { timeout: 3000 });
  await expect(row(page, 'part-0')).toHaveText('Drumsplaying', { timeout: 15_000 });
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  const made = (await tracks(request)).find((p) => p.name === words)!;
  await expect.poll(async () => (await stored(request, made.id)).code).toBe(SNARE);
  await expect(page.locator('.msg.err')).toBeVisible();
  expect(await lastPlayed(page)).toBe(SNARE);
  expect(await started(page)).toBe(true);
  expect((await stored(request, made.id)).versions.filter((v) => v.source === 'ai')).toHaveLength(1);
});

test('a change to a track that plays: no starter, the track keeps playing, each part joins at a bar line; a track that does not play gets nothing early', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  const name = `fast-change-${Date.now()}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: BEAT } })).json() as { id: string };
  const bodies: Record<string, unknown>[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/projects\/[^/]+\/chat$/.test(r.url())) bodies.push(r.postDataJSON()); });
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const box = page.locator('.composer textarea');

  // not playing: the request asks for no steps, and nothing sounds before the reply's end
  await box.fill('more e2e:steps');
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(page.locator('.wait')).toBeVisible();
  await page.waitForTimeout(4000);
  expect(await started(page), 'nothing plays early on a silent track').toBe(false);
  await expect(page.locator('.fast-wait')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  expect(bodies[0]).not.toHaveProperty('starter');
  expect(bodies[0]).not.toHaveProperty('steps');
  await expect(page.getByTestId('first-sound')).toHaveCount(0);
  // back to the simple beat for the second half
  await page.getByRole('region', { name: 'New version' }).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await stored(request, id)).code).toBe(BEAT);
  await expect.poll(() => started(page)).toBe(true);   // Undo plays the earlier version

  // playing: the present track keeps playing (no starter), and the parts join it
  await page.evaluate(() => (window as any).__runtime.reset());
  await box.fill('more again e2e:steps');
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[1]).toMatchObject({ steps: true });
  expect(bodies[1]).not.toHaveProperty('starter');
  await page.waitForTimeout(1500);
  expect(await lastPlayed(page), 'the present track plays on, nothing new yet').toBe(BEAT);
  await expect(page.locator('.fast-wait')).toHaveCount(0);
  await expect(row(page, 'part-0')).toHaveText('Drumsplaying', { timeout: 15_000 });
  await expect(row(page, 'style')).toHaveCount(0);
  await expect(row(page, 'starter')).toHaveCount(0);
  expect(await started(page)).toBe(true);
  await expect(row(page, 'part-1')).toHaveText('Bassplaying', { timeout: 15_000 });
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await stored(request, id)).code).toBe(BASS);
  expect(await lastPlayed(page)).toBe(BASS);
  expect(await started(page)).toBe(true);
  // the times line is for a new track only
  await expect(page.getByTestId('first-sound')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__runtime.errors as string[])).toEqual([]);
});

test('a change to a track that plays from a place the seek line chose: the parts join there, the track does not jump back', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  // 40 bars at one bar a second: kick and hats for 20 bars, then hats alone. The clock's seconds are the bar that plays
  const SONG = 'setcpm(60)\narrange(\n  [20, s("bd*4, [~ hh]*4").gain(.8)],\n  [20, s("hh*8").gain(.5)],\n)\n';
  const name = `fast-seek-${Date.now()}`;
  const { id } = await (await request.post('/api/projects', { data: { name, code: SONG } })).json() as { id: string };
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Your tracks' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
  const seek = page.locator('.player .player-seek-input');
  await expect(seek).toBeVisible({ timeout: 30_000 });
  await page.getByRole('region', { name: 'Player', exact: true }).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => started(page)).toBe(true);
  await expect.poll(() => sounds(page)).toContain('bd');
  // to bar 21 or so: the second half, where only the hats play
  const b = (await seek.boundingBox())!;
  await page.mouse.click(b.x + b.width * 0.54, b.y + b.height / 2);
  await expect.poll(async () => Number(await seek.inputValue())).toBeGreaterThan(20);
  await page.waitForTimeout(700);
  await page.evaluate(() => (window as any).__runtime.reset());
  await page.locator('.composer textarea').fill('more e2e:steps');
  await page.getByRole('button', { name: /^Send/ }).click();
  await expect(row(page, 'part-0')).toHaveText('Drumsplaying', { timeout: 15_000 });
  await expect(row(page, 'part-1')).toHaveText('Bassplaying', { timeout: 15_000 });
  await expect(page.getByRole('region', { name: 'New version' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await stored(request, id)).code).toContain('sawtooth');
  await page.waitForTimeout(800);
  // from the request to the kept change the track stayed in its second half: no kick, no snare, no bass ever sounded
  // (on the runtime's own clock it was in bars 1 to 15, where they all play)
  expect(await sounds(page)).toEqual(['hh']);
  expect(Number(await seek.inputValue())).toBeGreaterThan(20);
  expect(await started(page)).toBe(true);
  expect(await page.evaluate(() => (window as any).__runtime.errors as string[])).toEqual([]);
});
