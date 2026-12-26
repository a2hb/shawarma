// The parts pack's card and sheet (PartsPack.tsx), one state at a time, and the words of its list (partsApi.ts).
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test } from 'vitest';
import { registerCatalogue, setLang } from '../i18n';
import { ar } from '../i18n/ar';
import { packProgress, packRows, type PackView } from './partsApi';
import { PartsCardBody, PartsSheetBody, type Pack } from './PartsPack';

const FILES: PackView['files'] = [
  { file: 'drums.wav', kind: 'part', partId: 'p1', partName: 'drums' },
  { file: 'lute.wav', kind: 'part', partId: 'p2', partName: 'lute' },
  { file: 'flute.wav', kind: 'part', partId: 'p3', partName: 'flute' },
  { file: 'tavern-night.wav', kind: 'mix' },
  { file: 'tavern-night.mid', kind: 'midi' },
  { file: 'tavern-night-loop.wav', kind: 'loop' },
  { file: 'credits.txt', kind: 'credits' },
];
const MB = 1024 * 1024;
const view = (o: Partial<PackView> = {}): PackView => ({ available: true, allowed: true, files: FILES, tooMany: null, maxParts: 12, maxSeconds: 180, pack: null, ...o });
const done = (o: Partial<NonNullable<PackView['pack']>> = {}, midi: boolean = true): PackView['pack'] => ({
  id: 'pk_1', status: 'done', step: 7, steps: 7, current: true, createdAt: '2026-11-10T18:00:00Z', file: 'tavern-night-parts.zip', bytes: 24.1 * MB,
  url: '/api/projects/tavern/export-files/tavern-night-parts.zip',
  manifest: {
    files: FILES.filter((f) => midi || f.kind !== 'midi').map((f) => ({ ...f, bytes: f.kind === 'midi' ? 2048 : f.kind === 'credits' ? 900 : 6.7 * MB })),
    seconds: 24, frames: 24 * 48000, sampleRate: 48000, loop: { startCycle: 4, cycles: 4, seconds: 9.2, wrapped: true },
    midi: midi ? { tracks: 3, notes: 120, rounded: 0 } : null, ...(midi ? {} : { noMidi: 'the track has no notes to write down' }),
  },
  ...o,
});
const pack = (v: PackView | null, o: Partial<Pack> = {}): Pack => ({ view: v, error: '', asking: false, busy: v?.pack?.status === 'queued' || v?.pack?.status === 'running', request: async () => {}, remove: async () => {}, reload: async () => {}, ...o });
const card = (v: PackView | null, o: Partial<Pack> = {}) => renderToStaticMarkup(<PartsCardBody pack={pack(v, o)} onWall={() => {}} />);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

registerCatalogue('ar', ar);
afterEach(() => setLang('en'));

describe('the list', () => {
  test('before the pack is made: every file it will hold, with what it is, no sizes', () => {
    const rows = packRows(view());
    expect(rows.map((r) => r.file)).toEqual(FILES.map((f) => f.file));
    expect(rows.map((r) => r.what)).toEqual(['Drums, alone', 'Lute, alone', 'Flute, alone', 'The whole track', 'MIDI, 3 parts', 'Loops with no gap', 'Sound credits']);
    expect(rows.every((r) => r.bytes === undefined)).toBe(true);
    // the parts in the player's lane colours, the other files plain
    expect(rows.map((r) => r.colour)).toEqual(['var(--track-1)', 'var(--track-2)', 'var(--track-3)', null, null, null, null]);
  });

  test('a made pack: its own files and sizes; without MIDI the MIDI line is gone', () => {
    const rows = packRows(view({ pack: done() }));
    expect(rows.find((r) => r.kind === 'midi')).toMatchObject({ what: 'MIDI, 3 parts', bytes: 2048 });
    expect(packRows(view({ pack: done({}, false) })).some((r) => r.kind === 'midi')).toBe(false);
  });

  test('Arabic: the parts by their sound, the words in Arabic', () => {
    setLang('ar');
    const rows = packRows(view());
    expect(rows[0].what).toBe('طبول لحاله');
    expect(rows[4].what).toBe('ملف MIDI، 3 أجزاء');
    expect(packProgress(view({ pack: { id: 'pk_1', status: 'running', step: 2, steps: 6, current: true, createdAt: '' } }))).toBe('نجهّز الأجزاء: 3 من 6');
  });
});

describe('the card (laptop)', () => {
  test('not shown where the server cannot make packs, nor before it answered', () => {
    expect(card(null)).toBe('');
    expect(card(view({ available: false }))).toBe('');
  });

  test('Free: what it is, a Pro mark and Get the parts, no list', () => {
    const t = text(card(view({ allowed: false })));
    expect(t).toContain('Parts pack Pro');
    expect(t).toContain('Each part as its own file, a MIDI file and a file that loops with no gap. One zip.');
    expect(t).toContain('Get the parts');
    expect(t).not.toContain('drums.wav');
  });

  test('a paid plan, no pack yet: the files, then Get the parts', () => {
    const t = text(card(view()));
    expect(t).toContain('drums.wav Drums, alone');
    expect(t).toContain('credits.txt Sound credits');
    expect(t).toMatch(/Get the parts$|Get the parts /);
  });

  test('being made: how far, the wait words, Stop', () => {
    const t = text(card(view({ pack: { id: 'pk_1', status: 'running', step: 2, steps: 6, current: true, createdAt: '' } })));
    expect(t).toContain('Making the parts: 3 of 6');
    expect(t).toContain('Most tracks take under a minute');
    expect(t).toContain('Stop');
  });

  test('ready: each file with its size, Download the zip with the zip\'s size', () => {
    const t = text(card(view({ pack: done() })));
    expect(t).toContain('Download the zip · 24.1 MB');
    expect(t).toContain('drums.wav Drums, alone 6.7 MB');
    expect(t).toContain('tavern-night.mid MIDI, 3 parts 2 KB');
    expect(t).not.toContain('Get the parts');
  });

  test('ready from an earlier version: said, the old zip stays, Get the parts again', () => {
    const t = text(card(view({ pack: done({ current: false }) })));
    expect(t).toContain('This zip is of an earlier version of the track.');
    expect(t).toContain('Get the parts again');
    expect(t).toContain('Earlier zip · 24.1 MB');
  });

  test('no MIDI file: said on the card', () => {
    expect(text(card(view({ pack: done({}, false) })))).toContain('No MIDI file in this zip');
  });

  test('failed: its reason; stopped by the person: nothing to say', () => {
    expect(text(card(view({ pack: { id: 'pk_1', status: 'failed', step: 1, steps: 6, current: true, createdAt: '', error: 'The track is silent: there is no sound to put in a pack.', code: 'pack_song' } }))))
      .toContain('The track is silent');
    expect(text(card(view({ pack: { id: 'pk_1', status: 'failed', step: 1, steps: 6, current: true, createdAt: '', error: 'You stopped this parts pack.', code: 'pack_cancelled' } }))))
      .not.toContain('You stopped');
  });

  test('too many parts: said, and Get the parts cannot be pressed', () => {
    const html = card(view({ tooMany: 14 }));
    expect(text(html)).toContain('This track has 14 parts. The parts pack takes up to 12.');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Get the parts<\/button>/);
  });

  test('Arabic: the card in Arabic', () => {
    setLang('ar');
    const t = text(card(view({ pack: done() })));
    expect(t).toContain('حزمة الأجزاء');
    expect(t).toContain('نزّل ملف zip · 24.1 MB');
  });
});

describe('the sheet (phone)', () => {
  test('the track\'s name in the words, the files with sizes, one Download button at the foot', () => {
    const html = renderToStaticMarkup(<PartsSheetBody pack={pack(view({ pack: done() }))} name="Tavern night" phone onWall={() => {}} onClose={() => {}} />);
    expect(html).toContain('big-sheet');
    const t = text(html);
    expect(t).toContain('Each part of Tavern night as its own file');
    expect(t).toContain('drums.wav 6.7 MB');
    expect(t).not.toContain('Drums, alone');   // the phone shows the file and its size
    expect(html).toMatch(/parts-sheet-foot"><button[^>]*>.*Download the zip · 24.1 MB<\/button><\/div>/);
  });
});
