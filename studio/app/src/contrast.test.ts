// Contrast floors for the tokens the audit measured, in both themes: an on/off switch's track against the surfaces
// it sits on and its knob against the track (WCAG 1.4.11, 3:1), and the faint text on every surface (1.4.3, 4.5:1).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'tokens.css'), 'utf8');
const block = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return css.slice(at, css.indexOf('\n}', at));
};
const read = (b: string, name: string) => b.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];
const light = block('\n:root'), dark = block(':root[data-theme=\'dark\']');
const value = (theme: string, name: string) => read(theme, name) ?? read(light, name)!;

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

for (const [name, theme] of [['light', light], ['dark', dark]] as const) {
  test(`${name}: the switch track off is 3:1 against the surfaces, and so is its knob against it`, () => {
    const off = value(theme, '--switch-off');
    for (const surface of ['--bg', '--raised', '--sidebar', '--sunken']) expect(ratio(off, value(theme, surface)), surface).toBeGreaterThanOrEqual(3);
    expect(ratio(value(theme, '--switch-knob'), off)).toBeGreaterThanOrEqual(3);
  });
  test(`${name}: faint text is 4.5:1 on every surface`, () => {
    for (const surface of ['--bg', '--raised', '--sidebar', '--sunken', '--panel']) expect(ratio(value(theme, '--text-faint'), value(theme, surface)), surface).toBeGreaterThanOrEqual(4.5);
  });
}

// The main button's words on its ground: white on the brand's gradient, light and dark, English and Arabic, and the
// worlds whose button is one bright colour. Every page's real button is read in e2e-hosted/pixelsPublic.spec.ts.
test('a main button\'s words are 4.5:1 on every colour of its ground', () => {
  for (const name of ['--brand-cta', '--hm-cta']) {
    const all = [...css.matchAll(new RegExp(`${name}: (linear-gradient\\([^;]+\\));`, 'g'))].map((m) => m[1]);
    expect(all.length, name).toBeGreaterThan(0);
    for (const g of all) {
      const stops = g.match(/#[0-9a-f]{6}/gi) ?? [];
      expect(stops.length, `${name}: two plain colours`).toBe(2);
      for (const c of stops) expect(ratio('#ffffff', c), `${name} ${c}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  for (const [ink, ground] of [['--ed-night', '--ed-blue'], ['--ed-night', '--ed-blue-soft'], ['--tv-parchment', '--tv-seal'], ['--tv-parchment', '--tv-wine']]) {
    expect(ratio(value(light, ink), value(light, ground)), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  }
});
test('small ember words are 4.5:1 on the page and on a card, light and dark', () => {
  for (const theme of [light, dark]) for (const surface of ['--bg', '--raised']) expect(ratio(value(theme, '--brand-ember-text'), value(theme, surface)), surface).toBeGreaterThanOrEqual(4.5);
});
