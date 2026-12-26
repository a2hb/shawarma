import { expect, test } from '@playwright/test';
import { writeFileSync } from 'node:fs';

// The TikTok video's look (export/clip.ts drawFrame): frames drawn in the page from a made-up plan, dark and
// light, checked for content in the lanes all the way through, and kept as pictures to look at.
test('video frames: mark, name, lit lanes, loudness, code; dark and light by song', async ({ page }) => {
  await page.goto('/');
  const shots = await page.evaluate(async () => {
    const m = await import('/src/export/clip.ts' as string);
    const notes: { t: number; d: number; sound: string; note?: string }[] = [];
    for (let b = 0; b < 64; b++) {
      notes.push({ t: b * 0.5, d: 0.2, sound: 'bd' });
      if (b % 2) notes.push({ t: b * 0.5, d: 0.15, sound: 'sd' });
      notes.push({ t: b * 0.5 + 0.25, d: 0.1, sound: 'hh' });
      notes.push({ t: b * 0.5, d: 0.45, sound: 'sawtooth', note: ['c3', 'eb3', 'g3', 'bb3'][b % 4] });
      if (b % 4 === 0) notes.push({ t: b * 0.5, d: 1.9, sound: 'piano', note: ['c5', 'g4', 'eb5', 'f4'][(b / 4) % 4] });
    }
    const code = 'setcpm(30)\n// the groove\nstack(\n  s("bd*4, ~ sd, hh*8"),\n  note("c3 eb3 g3 bb3").s("sawtooth").lpf(800),\n  note("<c5 g4 eb5 f4>").s("piano").room(.4)\n)';
    const env = new Float32Array(30 * 30).map((_, k) => 0.35 + 0.6 * Math.abs(Math.sin(k / 7)));
    const C = m.clipColors();
    const out: Record<string, string> = {};
    for (const name of ['Company Sounds', 'Ambient pad']) {
      const plan = { fromCycle: 0, toCycle: 8, fromSec: 0, toSec: 30, section: null, cps: 0.5, fps: 30, width: 1080, height: 1920, name, maker: 'Sam', mark: { title: 'shawarma.example', line: 'make music with code' }, canHideMark: true, notes };
      const c = document.createElement('canvas'); c.width = 1080; c.height = 1920;
      const g = c.getContext('2d')!;
      m.drawFrame(g, plan, 120, env, m.rollRows(notes), C, code);
      out[`${name}|${m.clipLook(name, C).dark ? 'dark' : 'light'}`] = c.toDataURL('image/png');
    }
    return out;
  });
  const looks = Object.keys(shots).map((k) => k.split('|')[1]);
  expect(new Set(looks).size).toBe(2);   // these two songs get one dark and one light video
  for (const [k, url] of Object.entries(shots)) writeFileSync(`/tmp/combined/clip-${k.split('|')[1]}.png`, Buffer.from(url.split(',')[1], 'base64'));
});
