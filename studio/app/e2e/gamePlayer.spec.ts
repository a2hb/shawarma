// The game files' web player (public/game/shawarma-player.js, made from shared/stage.mjs) in Chromium and in WebKit,
// measured on the sound it makes: when a change lands against the bar line, that a loop has no gap, that the layers
// stay in step, and that nothing clips. The page is made here, so the test needs none of the app's servers' data.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test, webkit, type Page } from '@playwright/test';
import { launch } from './browsers';

const game = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/game');
const SR = 48000;
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };

/** A mono-in-stereo WAV of a constant level: a change of level is then exact to the sample. */
function level(value: number, frames: number): Buffer {
  const b = Buffer.alloc(44 + frames * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames * 2; i++) b.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  return b;
}
// two tracks: one bar is 1 second in the first and .8 in the second; the layers are levels that add up
const LIST = {
  tracks: {
    one: { layers: ['a.wav', 'b.wav', 'c.wav'], frames: 4 * SR, pad: 480, bars: 4, beats: 4 },
    two: { layers: ['d.wav'], frames: 3.2 * SR, pad: 480, bars: 4, beats: 4 },
  },
  stingers: { win: { file: 's.wav', frames: SR / 2, at: 'beat', stop: true }, pickup: { file: 's.wav', frames: SR / 2, at: 'now' } },
};
const FILES: Record<string, Buffer> = {
  'a.wav': level(0.3, 4 * SR + 960), 'b.wav': level(0.2, 4 * SR + 960), 'c.wav': level(0.1, 4 * SR + 960), 'd.wav': level(0.5, 3.2 * SR + 960), 's.wav': level(0.4, SR / 2),
  'track.json': Buffer.from(JSON.stringify(LIST)),
  'page.html': Buffer.from('<!doctype html><button id="go">go</button><script src="shawarma-player.js"></script>'),
};

const highest = (v: number[]) => v.reduce((a, b) => Math.max(a, b), -Infinity);
const lowest = (v: number[]) => v.reduce((a, b) => Math.min(a, b), Infinity);

for (const [name, type] of [['Chromium', chromium], ['WebKit', webkit]] as const) {
  test.describe(name, () => {
    let page: Page;
    let close: (() => Promise<void>) | undefined;
    test.beforeAll(async () => {
      const browser = await launch(type, { headless: true, ...(name === 'Chromium' ? { args: ['--mute-audio', '--disable-audio-output', '--autoplay-policy=document-user-activation-required'] } : {}) });
      page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
      close = () => browser.close();
      await page.route(/^https:\/\/(game|site)\.test\//, async (route) => {
        const { hostname, pathname } = new URL(route.request().url());
        const f = pathname.slice(1);
        const body = (hostname === 'game.test' && FILES[f]) || await fs.readFile(path.join(game, path.basename(f)));
        await route.fulfill({ body, contentType: TYPES[path.extname(f)] ?? 'application/octet-stream' });
      });
    });
    test.afterAll(() => close?.());

    /** Runs a scene on an offline context: `steps` at their times, and the left channel that came out. */
    const offline = async (seconds: number, steps: { at: number; do: string }[]) => { await page.goto('https://game.test/page.html'); return page.evaluate(async ({ seconds, steps, SR }) => {
      const ctx = new OfflineAudioContext(2, seconds * SR, SR);
      const P = (window as any).ShawarmaPlayer;
      const music = P.create('track.json', { context: ctx });
      const landed: (number | null)[] = [];
      const act = async (code: string) => { const r = await new Function('music', `return ${code}`)(music); landed.push(r ? r.at : null); };
      await music.preload('one'); await music.preload('two');
      for (const s of steps) if (s.at > 0) void ctx.suspend(s.at).then(async () => { await act(s.do); await ctx.resume(); });
      for (const s of steps) if (s.at === 0) await act(s.do);
      const out = (await ctx.startRendering()).getChannelData(0);
      return { landed, out: Array.from(out) };
    }, { seconds, steps, SR }); };

    test('an intensity change lands on the bar line, to the sample, and the layers add up', async () => {
      const { landed, out } = await offline(6, [{ at: 0, do: 'music.play("one")' }, { at: 1.5, do: 'music.setIntensity(0.5)' }, { at: 2.5, do: 'music.setIntensity(1)' }, { at: 3.5, do: 'music.setIntensity(0)' }]);
      const start = landed[0]!;
      // each change is on a whole number of bars from the start
      expect(landed.slice(1).map((t) => t! - start)).toEqual([2, 3, 4].map((n) => expect.closeTo(n, 6)));
      const v = (t: number) => out[Math.round(t * SR)];
      // the level is the old one until 5 ms before the line, and the new one from the line on
      for (const [bar, before, after] of [[2, 0.3, 0.5], [3, 0.5, 0.6], [4, 0.6, 0.3]]) {
        expect(v(start + bar - 0.006)).toBeCloseTo(before, 3);
        expect(v(start + bar + 0.0001)).toBeCloseTo(after, 3);
      }
      const line = Math.round((start + 2) * SR);
      const done = out.findIndex((x, i) => i > line - 1000 && x > 0.4995);
      console.log(`${name}: the level is there ${((done - line) / SR * 1000).toFixed(2)} ms from the bar line`);
      expect(Math.abs(done - line)).toBeLessThanOrEqual(2);
      expect(highest(out)).toBeLessThan(0.602);
      // the loop goes round at 4 seconds with no gap
      const round = Math.round((start + 4) * SR);
      expect(Math.min(...out.slice(round - 200, round + 200))).toBeGreaterThan(0.299);
    });

    test('a crossfade starts on the bar line, never dips to silence and never goes over', async () => {
      const { landed, out } = await offline(6, [{ at: 0, do: 'music.play("one")' }, { at: 0.5, do: 'music.crossfadeTo("one")' }, { at: 1.3, do: 'music.crossfadeTo("two")' }]);
      const [start, first, second] = landed as number[];
      expect(first - start).toBeCloseTo(1, 6);
      expect(second - start).toBeCloseTo(2, 6);
      const from = Math.round((start + 0.01) * SR);
      expect(highest(out)).toBeLessThan(0.52);
      expect(lowest(out.slice(from))).toBeGreaterThan(0.28);
      expect(out[Math.round((second + 1.5) * SR)]).toBeCloseTo(0.5, 3);
      expect(out[Math.round((second - 0.006) * SR)]).toBeCloseTo(0.3, 3);
    });

    test('a short sound turns the music down under it and back up; win ends the music', async () => {
      const { landed, out } = await offline(5, [{ at: 0, do: 'music.play("one")' }, { at: 0.6, do: 'music.stinger("pickup")' }, { at: 2.6, do: 'music.stinger("win")' }]);
      const v = (t: number) => out[Math.round(t * SR)];
      expect(v(landed[1]! + 0.2)).toBeCloseTo(0.3 * 0.5 + 0.4, 2);
      expect(v(landed[1]! + 1.2)).toBeCloseTo(0.3, 2);
      expect((landed[2]! - landed[0]!) * 4).toBeCloseTo(Math.round((landed[2]! - landed[0]!) * 4), 5);   // on a beat
      expect(v(landed[2]! + 0.6)).toBeCloseTo(0, 3);
    });

    test('real sound: the MP3 loop has no gap, the layers are in step, and all of them together do not clip', async () => {
      await page.goto('https://site.test/example.html');
      const r = await page.evaluate(async (SR) => {
        const list = await (await fetch('track.json')).json();
        const [key, t] = Object.entries<any>(list.tracks)[0];
        const sec = t.frames / SR;
        const play = async (intensity: number, solo?: number) => {
          const ctx = new OfflineAudioContext(2, Math.ceil((sec * 2 + 0.5) * SR), SR);
          const l = solo === undefined ? list : { ...list, tracks: { [key]: { ...t, layers: [t.layers[solo]] } } };
          const music = (window as any).ShawarmaPlayer.create({ ...l, base: '' }, { context: ctx });
          music.setIntensity(intensity);
          const { at } = await music.play(key);
          const b = await ctx.startRendering();
          return { at, l: b.getChannelData(0), r: b.getChannelData(1) };
        };
        const all = await play(1);
        const alone = [await play(0, 0), await play(0, 1), await play(0, 2)];
        let peak = 0; let sum = 0;
        for (let i = 0; i < all.l.length; i++) { peak = Math.max(peak, Math.abs(all.l[i]), Math.abs(all.r[i])); sum = Math.max(sum, Math.abs(all.l[i] - alone[0].l[i] - alone[1].l[i] - alone[2].l[i])); }
        // the join of the first and the second time round, beside every step inside
        const at = Math.round((all.at + sec) * SR);
        const steps: number[] = [];
        for (let i = Math.round(all.at * SR) + 100; i < at - 100; i++) steps.push(Math.abs(all.l[i] - all.l[i - 1]));
        steps.sort((a, b) => a - b);
        let seam = 0;
        for (let i = at - 2; i <= at + 2; i++) seam = Math.max(seam, Math.abs(all.l[i] - all.l[i - 1]));
        // the second time round against the first, away from the start
        let again = 0;
        const n = Math.round(sec * SR), from = Math.round(all.at * SR);
        for (let i = from + 4800; i < from + 0.4 * SR; i++) again = Math.max(again, Math.abs(all.l[i] - all.l[i + n]));
        const decoded = await new OfflineAudioContext(2, 1, SR).decodeAudioData(await (await fetch(t.layers[0])).arrayBuffer());
        return { peak, sum, seam, inside: steps[Math.floor(steps.length * 0.999)], again, extra: decoded.length - t.frames - 2 * t.pad };
      }, SR);
      console.log(`${name}: peak of all layers ${(20 * Math.log10(r.peak)).toFixed(2)} dBFS; join step ${r.seam.toFixed(4)}, inside ${r.inside.toFixed(4)}; layers alone against together ${r.sum.toExponential(1)}; ${r.extra} samples of MP3 edge`);
      expect(r.peak).toBeLessThan(1);
      expect(r.seam).toBeLessThanOrEqual(r.inside);
      expect(r.sum).toBeLessThan(1e-4);
      expect(r.again).toBeLessThan(0.02);
    });

    test('the example page: a tap starts the sound, a level changes on the bar line, and it speaks Arabic', async () => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto('https://site.test/example.html?lang=en');
      await page.getByRole('button', { name: 'Play' }).click();
      await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
      await expect.poll(() => page.evaluate(() => { const m = (window as any).shawarmaExample; return m.context?.state === 'running' && m.context.currentTime > 0.3; }), { timeout: 20_000 }).toBe(true);   // a busy Mac's sound clock can run slow
      const land = await page.evaluate(() => { const m = (window as any).shawarmaExample; const now = m.context.currentTime; const r = m.setIntensity(1); return { now, at: r.at }; });
      expect(land.at).toBeGreaterThan(land.now);
      await page.getByRole('button', { name: 'Level up' }).click();
      await page.getByRole('button', { name: 'Tense', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Tense', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await page.getByRole('button', { name: 'العربية' }).click();
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await page.getByRole('button', { name: 'إيقاف' }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(errors).toEqual([]);
    });
  });
}
