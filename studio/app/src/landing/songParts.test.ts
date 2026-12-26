import { afterEach, describe, expect, it, test } from 'vitest';
import { registerCatalogue, setLang } from '../i18n';
import { ar } from '../i18n/ar';
import { MADE_PAGES } from './made/pages';
import { songView } from './made/view';
import { SNIPPETS } from './learn/snippets';
import { drumGrid, drumName, drumRows, songBpm, songLayers, songParts } from './songParts';

const ARRANGED = `setcpm(34) // a jig in 6/8

const rain = s("pink")
const lute = note("c3")
const tune = note("d5")

arrange(
  [4, stack(rain, lute)],              // the door opens
  [8, stack(rain, lute, tune)],        // the band plays
)
`;

test('parts come from the arrange lines: bars, layers and the comment as the name', () => {
  expect(songParts(ARRANGED)).toEqual([
    { name: 'The door opens', short: 'rain, lute', bars: 4 },
    { name: 'The band plays', short: 'rain, lute, tune', bars: 8 },
  ]);
  expect(songLayers(ARRANGED)).toEqual(['rain', 'lute', 'tune']);
});

test('a song with no arrange is one repeat of its parts', () => {
  expect(songParts('const drums = s("bd")\nconst bass = note("c2")\nstack(drums, bass)')).toEqual([{ name: 'On repeat', short: 'drums, bass', bars: 1 }]);
});

test('the tempo: said in the comment, or setcpm(bpm/4); a bare setcpm is not a tempo (a jig in 6/8)', () => {
  expect(songBpm('setcpm(35) // 140 BPM, C major')).toBe(140);
  expect(songBpm('setcpm(90/4)')).toBe(90);
  expect(songBpm('setcpm(34) // a jig in 6/8')).toBeNull();
  expect(songBpm('s("bd")')).toBeNull();
});

test('every "Made for" page\'s featured song has parts; the drum machine\'s has a tempo and a pattern', () => {
  for (const p of MADE_PAGES) expect(songParts(songView(p.songs[0]).code).length, p.id).toBeGreaterThan(0);
  const beat = songView(MADE_PAGES.find((p) => p.theme === 'drum-machine')!.songs[0]).code;
  expect(songBpm(beat)).toBe(90);
  expect(drumRows(beat).length).toBeGreaterThan(0);
});

test('a drum pattern as 16 steps a row (the boom bap the drum page plays)', () => {
  const rows = drumRows(SNIPPETS.boomBap);
  const pic = rows.map((r) => `${r.name}: ${r.steps.map((x) => (x ? 'x' : '.')).join('')}`);
  expect(pic).toEqual([
    'Kick: x..x..x...x.....',
    'Snare: ....x.......x...',
    'Hi-hat: x.x.x.x.x.x.x.x.',
  ]);
});

test('the Arabic music page: the grid shows the darbuka the page explains, in the eight steps it counts', () => {
  const page = MADE_PAGES.find((p) => p.id === 'arabic-music')!;
  expect(page.songs).toHaveLength(2);
  for (const s of page.songs) {
    const rows = drumGrid(songView(s).code);
    // dum tek - tek dum - tek -, the riq on every step, ka on the rests: the code's own layers
    expect(rows.map((r) => `${r.name}: ${r.steps.map((x) => (x ? 'x' : '.')).join('')}`)).toEqual(['Dum: x...x...', 'Tek: .x.x..x.', 'Riq: xxxxxxxx', 'Ka: ..x..x.x']);
  }
  expect(drumGrid(SNIPPETS.boomBap)[0].steps).toHaveLength(16);
});

test('no drum machine shows a raw sound name, in either language', () => {
  registerCatalogue('ar', ar);
  for (const lang of ['en', 'ar'] as const) {
    setLang(lang);
    for (const p of MADE_PAGES.filter((x) => x.theme === 'drum-machine')) for (const s of p.songs) {
      const rows = drumGrid(songView(s).code);
      expect(rows.length, p.id).toBeGreaterThan(0);
      for (const r of rows) expect(drumName(r.sound), r.sound).not.toBe(r.sound);
    }
  }
  setLang('en');
});

describe('parts in the page language', () => {
  afterEach(() => setLang('en'));
  it('every "Made for" player names its parts and layers in Arabic on Arabic pages', () => {
    registerCatalogue('ar', ar);
    setLang('ar');
    for (const p of MADE_PAGES) {
      const code = p.songs[0] && 'own' in p.songs[0] ? p.songs[0].own.code : undefined;
      if (!code) continue;
      for (const part of songParts(code)) {
        expect(part.name, p.id).toMatch(/[؀-ۿ]/);
        expect(part.name, p.id).not.toMatch(/[A-Za-z]/);
        expect(part.short, p.id).not.toMatch(/[A-Za-z]/);
      }
    }
  });
  it('English never shows "song" in a part name', () => {
    for (const p of MADE_PAGES) {
      const code = p.songs[0] && 'own' in p.songs[0] ? p.songs[0].own.code : undefined;
      for (const part of code ? songParts(code) : []) expect(part.name, p.id).not.toMatch(/\bsongs?\b/i);
    }
  });
});
