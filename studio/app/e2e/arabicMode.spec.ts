// Deep Arabic mode. The engine plays a maqam's quarter tone as written (measured from a rendered sample here, not
// read from names); the request screen has one switch and three pickers; the picks go with the request; under the
// reply the server says what the track used and checks its notes against the maqam.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

type Listed = { id: string; name: string };
const tracks = async (request: APIRequestContext) => (await (await request.get('/api/projects')).json()) as Listed[];
const noTracks = async (request: APIRequestContext) => { for (const p of await tracks(request)) await request.delete(`/api/projects/${p.id}`); };
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!;

async function runtimeReady(page: Page) {
  await page.goto('/');
  const ready = page.getByRole('link', { name: 'Start from a ready track' });
  await ready.or(page.locator('.cm-content')).first().waitFor();
  if (await ready.isVisible()) { await ready.click(); await page.getByRole('button', { name: 'Start with a beat' }).click(); }
  await page.waitForFunction(() => (window as any).__runtime?.ready === true, null, { timeout: 60_000 });
}

test('the engine plays the quarter tone as written: E half-flat measured from rendered audio, on a synth, the oud and the ney', async ({ page }) => {
  await runtimeReady(page);
  const r = await page.evaluate(async () => {
    const p = (window as any).__runtime;
    const o = { targetSec: 1000, minSec: 1000, maxSec: 1000, longSec: 1000 };
    const SR = 48000;
    // a sine's frequency from its upward zero crossings
    const hz = (ch: Float32Array, a: number, b: number) => {
      const ups: number[] = [];
      for (let i = Math.round(a * SR) + 1; i < b * SR; i++) if (ch[i - 1] < 0 && ch[i] >= 0) ups.push(i);
      return (SR * (ups.length - 1)) / (ups[ups.length - 1] - ups[0]);
    };
    // a recording played at another pitch is the same sound, faster: the rate (in cents) at which the reference, read
    // faster, matches the note best (normalised correlation over its first 0.4 s), searched 1 cent at a time
    const ratioCents = (ref: Float32Array, note: Float32Array, lo: number, hi: number) => {
      const n = Math.round(0.4 * SR), from = Math.round(0.01 * SR);
      let best = { cents: NaN, score: -Infinity };
      for (let c = lo; c <= hi; c++) {
        const rate = 2 ** (c / 1200);
        let dot = 0, a2 = 0, b2 = 0;
        for (let i = from; i < from + n; i++) {
          const x = i * rate, k = Math.floor(x), f = x - k;
          const a = ref[k] * (1 - f) + ref[k + 1] * f, b = note[i];
          dot += a * b; a2 += a * a; b2 += b * b;
        }
        const score = dot / Math.sqrt(a2 * b2);
        if (score > best.score) best = { cents: c, score };
      }
      return best;
    };
    const render = async (code: string) => (await p.render(`setcpm(30)\n${code}`, 0, 1, o));
    const sine = await render('note("63.5").s("sine").gain(.5)');
    // the oud is keyed every 3 semitones and each key is its own file (a double course a fixed 2.5 ms later), so the
    // reference is the key the quarter tone is played from: eb3, read 50 cents faster
    const oudRef = await render('note("51").s("oud")');     // eb3: the recorded key itself
    const oudQt = await render('note("51.5").s("oud")');    // E half-flat 3: played from eb3, 50 cents up
    const neyRef = await render('note("74").s("ney")');      // d5: recorded
    const neyQt = await render('note("75.5").s("ney")');     // E half-flat 5: from d5, 150 cents up
    return {
      missing: [sine, oudRef, oudQt, neyRef, neyQt].flatMap((x: any) => x.missing),
      sineHz: hz(sine.channels[0], 0.2, 1.8),
      oud: ratioCents(oudRef.channels[0], oudQt.channels[0], 0, 100),
      ney: ratioCents(neyRef.channels[0], neyQt.channels[0], 100, 200),
    };
  });
  expect(r.missing).toEqual([]);
  // 63.5 = E half-flat 4: 440 * 2^(-5.5/12) = 320.24 Hz (E4 329.63, E flat 4 311.13)
  const cents = 1200 * Math.log2(r.sineHz / (440 * 2 ** (-5.5 / 12)));
  expect(Math.abs(cents), `${r.sineHz} Hz`).toBeLessThan(3);
  // the recordings: within 3 cents of the quarter tone, and the match is a real one
  expect(Math.abs(r.oud.cents - 50), JSON.stringify(r.oud)).toBeLessThanOrEqual(3);
  expect(r.oud.score).toBeGreaterThan(0.9);
  expect(Math.abs(r.ney.cents - 150), JSON.stringify(r.ney)).toBeLessThanOrEqual(3);
  expect(r.ney.score).toBeGreaterThan(0.9);
});

test('laptop: the switch, the three picks, the request sent with them, what it used and "every note is inside"', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await request.put('/api/view', { data: { showCode: false } });
  await noTracks(request);
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('shawarma.arabicMode'));
  await page.reload();
  // off on an English page, but there; the ideas show
  const sw = page.getByRole('switch', { name: 'Arabic mode الوضع العربي' });
  await expect(sw).not.toBeChecked();
  await expect(page.getByRole('group', { name: 'Ideas' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Maqam المقام' })).toHaveCount(0);
  await sw.check();
  await expect(page.getByRole('group', { name: 'Ideas' })).toHaveCount(0);
  const maqam = page.getByRole('group', { name: 'Maqam المقام' });
  const rhythm = page.getByRole('group', { name: 'Rhythm الإيقاع' });
  const lead = page.getByRole('group', { name: 'Lead instrument الآلة الرئيسية' });
  await expect(maqam.getByRole('button')).toHaveText(['Rast راست', 'Bayati بياتي', 'Hijaz حجاز', 'Saba صبا', 'Nahawand نهاوند', 'Kurd كرد']);
  await expect(rhythm.getByRole('button')).toHaveText(['Maqsum مقسوم', 'Saidi صعيدي', 'Baladi بلدي', 'Malfuf ملفوف']);
  await expect(lead.getByRole('button')).toHaveText(['Oud عود', 'Ney ناي']);
  for (const [g, n] of [[maqam, 'Bayati'], [rhythm, 'Maqsum'], [lead, 'Oud']] as const) await expect(g.getByRole('button', { name: new RegExp(`^${n}`) })).toHaveAttribute('aria-pressed', 'true');
  const scale = page.getByRole('list', { name: 'The notes of maqam Bayati' });
  await expect(scale.getByRole('listitem')).toHaveCount(7);
  await expect(scale.locator('li.qt')).toHaveAttribute('aria-label', 'E half-flat');
  await expect(page.getByText('Bayati has one quarter tone: E half-flat. It plays as written, not moved to the nearest piano note.')).toBeVisible();
  // a tap picks another, a tap on the picked one takes it off (each picker is optional), and back
  await maqam.getByRole('button', { name: /^Rast/ }).click();
  await expect(page.getByRole('list', { name: 'The notes of maqam Rast' }).locator('li.qt')).toHaveCount(2);
  await maqam.getByRole('button', { name: /^Rast/ }).click();
  await expect(maqam.locator('[aria-pressed="true"]')).toHaveCount(0);
  await expect(page.locator('.arabic-scale')).toHaveCount(0);
  await maqam.getByRole('button', { name: /^Bayati/ }).click();
  // the box, then the Arabic pickers under it, inside the Describe it panel; nothing wider than the screen
  const [askField, card, panel] = [await box(page.locator('#ask-words')), await box(page.locator('.arabic-mode')), await box(page.locator('.ask-box'))];
  expect(card.y).toBeGreaterThan(askField.y + askField.height);
  expect(card.y + card.height).toBeLessThanOrEqual(panel.y + panel.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
  await shot(page, 'laptop-1-pickers');

  // the request: the person's words and the picks' precise words, with the picks themselves
  const sent: any[] = [];
  page.on('request', (r) => { if (/\/api\/projects\/[^/]+\/chat$/.test(r.url()) && r.method() === 'POST') sent.push(r.postDataJSON()); });
  await page.getByRole('textbox', { name: 'What do you want to hear?' }).fill('a calm majlis evening e2e:maqam-in');
  await page.getByRole('button', { name: 'Make my track' }).click();
  await expect(page.locator('.msg.user')).toHaveText(/a calm majlis evening e2e:maqam-in\. Maqam Bayati on D, maqsum rhythm, oud in front\.$/);
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].arabic).toEqual({ maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' });
  // the track is named after the person's words only
  await expect(page.locator('.chat-title')).toContainText('a calm majlis evening e2e:maqam-in');
  // under the reply: what it used and the server's check, then Arabic ideas
  const reply = page.locator('[data-arabic]');
  await expect(reply.getByRole('list', { name: 'What it used' }).getByRole('listitem')).toHaveText(['Maqam Bayati', 'Maqsum, 4 beats', 'Lead: oud', '1 quarter tone'], { timeout: 30_000 });
  await expect(reply.locator('[data-check]')).toHaveText('Every note is inside the maqam.');
  await expect(reply.getByRole('button', { name: 'Fix them' })).toHaveCount(0);
  await expect(reply.getByRole('group', { name: 'Arabic ideas' }).getByRole('button')).toHaveText(['Try maqam Hijaz', 'Saidi rhythm', 'Ney in front']);
  await shot(page, 'laptop-2-reply');
  // the card stays with the chat after a reload
  await page.reload();
  await expect(page.locator('[data-arabic] [data-check]')).toHaveText('Every note is inside the maqam.', { timeout: 30_000 });
});

test('phone, mode off: a small switch inside the Describe it panel, under Make my track (on the first screen); on, the pickers open in the panel', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await noTracks(request);
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('shawarma.arabicMode', JSON.stringify({ on: false, picks: { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' } })));
  await page.reload();
  const sw = page.getByRole('switch', { name: 'Arabic mode الوضع العربي' });
  await expect(sw).not.toBeChecked();
  const make = page.getByRole('button', { name: 'Make my track' });
  const [sb, mb, pb] = [await box(page.locator('.arabic-mode')), await box(make), await box(page.locator('.ask-box'))];
  expect(sb.y).toBeGreaterThanOrEqual(mb.y + mb.height);
  expect(sb.y + sb.height).toBeLessThanOrEqual(pb.y + pb.height);
  expect(mb.y + mb.height).toBeLessThanOrEqual(664);
  expect(sb.x + sb.width).toBeLessThanOrEqual(390);
  await sw.check();
  await expect(page.getByRole('group', { name: 'Maqam المقام' })).toBeVisible();
  const after = await box(page.locator('.ask-box'));
  expect((await box(page.locator('.arabic-mode'))).y + (await box(page.locator('.arabic-mode'))).height).toBeLessThanOrEqual(after.y + after.height);
  // the box and Make my track stay where they were, on the first screen
  expect((await box(make)).y + (await box(make)).height).toBeLessThanOrEqual(664);
});

test('phone: notes outside the maqam are counted from the code, and "Fix them" sends a change that brings them inside', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await noTracks(request);
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('shawarma.arabicMode', JSON.stringify({ on: true, picks: { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' } })));
  await page.reload();
  await expect(page.getByRole('switch', { name: 'Arabic mode الوضع العربي' })).toBeChecked();
  // on the phone the pickers open in the panel under the box and Make my track; rows scroll sideways; targets are 44 px
  const [q, field, make, card] = [await box(page.locator('#start-title')), await box(page.getByRole('textbox', { name: 'What do you want to hear?' })), await box(page.getByRole('button', { name: 'Make my track' })), await box(page.locator('.arabic-mode'))];
  expect(q.y + q.height).toBeLessThanOrEqual(field.y);
  expect(field.y + field.height).toBeLessThanOrEqual(make.y);
  expect(make.y + make.height).toBeLessThanOrEqual(card.y);
  expect(make.y + make.height).toBeLessThanOrEqual(844);
  for (const b of await page.locator('.arabic-chip').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, 'phone-1-pickers');

  const sent: any[] = [];
  page.on('request', (r) => { if (/\/api\/projects\/[^/]+\/chat$/.test(r.url()) && r.method() === 'POST') sent.push(r.postDataJSON()); });
  const words = page.getByRole('textbox', { name: 'What do you want to hear?' });
  await words.fill('a slow evening e2e:maqam-out');
  await page.getByRole('button', { name: 'Make my track' }).click();
  const reply = page.locator('[data-arabic]').last();
  await expect(reply.locator('[data-check]')).toContainText('2 notes are outside the maqam: E, B.', { timeout: 30_000 });
  await expect(reply.locator('[data-check]')).toHaveAttribute('data-check', 'outside');
  // the next ideas are the card's Arabic ones (the generic ideas wait); its taps work once the change is kept
  await expect(page.getByRole('group', { name: 'Ideas for this track' })).toHaveCount(0);
  await expect(reply.getByRole('button', { name: 'Fix them' })).toBeEnabled({ timeout: 30_000 });
  await shot(page, 'phone-2-outside');
  await reply.getByRole('button', { name: 'Fix them' }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].message).toBe('Move the notes outside maqam Bayati (E, B) onto its notes: D, E half-flat, F, G, A, B flat, C.');
  // it went with the kept change's code (the card's taps wait until the change above it is kept)
  expect(sent[1].code).toContain('50 52 53 55 57 59 60 62');
  expect(sent[1].arabic).toEqual({ maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' });
  await expect(page.locator('[data-arabic]')).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator('[data-arabic]').last().locator('[data-check]')).toHaveText('Every note is inside the maqam.');
  // only the newest card offers taps
  await expect(page.locator('[data-arabic]').first().getByRole('button')).toHaveCount(0);
  await shot(page, 'phone-3-fixed');
});

test('Saudi Arabic, right to left, on phone 390x844 and laptop: on by itself, Arabic names, the request in Arabic', async ({ page, request }) => {
  await noTracks(request);
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await page.goto('/ar');
    await page.evaluate(() => localStorage.removeItem('shawarma.arabicMode'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await page.evaluate(() => document.fonts.ready);
    const sw = page.getByRole('switch', { name: 'الوضع العربي' });
    await expect(sw).toBeChecked();   // on for the Arabic pages
    const maqam = page.getByRole('group', { name: 'المقام' });
    await expect(maqam.getByRole('button')).toHaveText(['راست', 'بياتي', 'حجاز', 'صبا', 'نهاوند', 'كرد']);
    await expect(page.getByRole('group', { name: 'الإيقاع' }).getByRole('button')).toHaveText(['مقسوم', 'صعيدي', 'بلدي', 'ملفوف']);
    await expect(page.getByRole('group', { name: 'الآلة الرئيسية' }).getByRole('button')).toHaveText(['عود', 'ناي']);
    await expect(page.locator('.arabic-scale li.qt')).toHaveAttribute('aria-label', 'مي نص بيمول');
    await expect(page.getByText('مقام بياتي فيه ربع تون واحد: مي نص بيمول. ينعزف مثل ما هو، ما نقرّبه لأقرب نوتة بيانو.')).toBeVisible();
    // right to left: the first maqam at the right, the next to its left; the scale starts at the right with ري
    const [a, b] = [await box(maqam.getByRole('button').nth(0)), await box(maqam.getByRole('button').nth(1))];
    expect(a.x).toBeGreaterThan(b.x);
    const notes = page.locator('.arabic-scale li');
    expect((await box(notes.nth(0))).x).toBeGreaterThan((await box(notes.nth(1))).x);
    expect(await page.locator('.arabic-mode').evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
    // the small switch inside the panel: the switch first, at the right, its words after it
    const [label, toggle] = [await box(page.locator('.arabic-switch span')), await box(sw)];
    expect(toggle.x).toBeGreaterThan(label.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    // the whole screen fits: the box ends on it
    const field = await box(page.getByRole('textbox', { name: 'وش تبغى تسمع؟' }));
    expect(field.y + field.height).toBeLessThanOrEqual(size.height);
    await shot(page, size.width < 700 ? 'phone-ar-1-pickers' : 'laptop-ar-1-pickers');
  }
  // the request in Arabic, and the card in Arabic
  await page.getByRole('textbox', { name: 'وش تبغى تسمع؟' }).fill('سهرة في المجلس e2e:maqam-in');
  await page.getByRole('button', { name: 'سوّ لحني', exact: true }).click();
  await expect(page.locator('.msg.user')).toContainText('سهرة في المجلس e2e:maqam-in. مقام بياتي على ري، إيقاع مقسوم والعود في المقدمة.');
  const reply = page.locator('[data-arabic]');
  await expect(reply.locator('[data-check]')).toHaveText('كل النوتات داخل المقام.', { timeout: 30_000 });
  await expect(reply.getByRole('group', { name: 'أفكار عربية' }).getByRole('button')).toHaveText(['جرّب مقام حجاز', 'إيقاع صعيدي', 'خلّ الناي في المقدمة']);
  await shot(page, 'phone-ar-2-reply');
});
