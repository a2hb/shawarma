import { expect, test } from 'vitest';
import type { AnalysisReport, ToneLevels } from '@shawarma/shared';
import { formatListen, listen } from './listen';
import { listenCard, wrap } from './listenCard';
// real measurements (studio audio/tone.ts in Chromium): the app's templates, and four songs made bad on purpose
import fixtures from './listen.fixtures.json';

const tone = (o: Omit<Partial<ToneLevels>, 'bands'> & { bands?: Partial<ToneLevels['bands']> } = {}): ToneLevels => ({
  lufs: -14, width: 0.15, onsetsPerSec: 4, crestDb: 11, ...o,
  bands: { bass: 0.35, lowMid: 0.2, mid: 0.3, high: 0.15, ...o.bands },
});
const report = (sections: { label: string; t: ToneLevels; from: number; to: number; clipped?: number }[], whole: ToneLevels = tone()): AnalysisReport => ({
  fromSec: 0, toSec: sections.at(-1)?.to ?? 8, peakDb: -1, clipped: sections.reduce((n, s) => n + (s.clipped ?? 0), 0), tone: whole,
  sections: sections.map((s) => ({ label: s.label, peakDb: -1, rmsDb: -14, clipped: s.clipped ?? 0, startSec: s.from, endSec: s.to, tone: s.t })),
});

test('an app that sends levels only: nothing to listen to', () => {
  expect(listen({ fromSec: 0, toSec: 4, peakDb: -3, clipped: 0, sections: [{ label: 'all', peakDb: -3, rmsDb: -15, clipped: 0 }] })).toBeNull();
});

test('a balanced mix has no findings', () => {
  const l = listen(report([{ label: 'intro', t: tone({ lufs: -18 }), from: 0, to: 8 }, { label: 'drop', t: tone({ lufs: -12 }), from: 8, to: 16 }]))!;
  expect(l.findings).toEqual([]);
  expect(formatListen(l, report([]))).toContain('nothing stands out');
});

test('the same problem in two sections is one finding naming both; fixes come before taste notes', () => {
  const muddy = tone({ lufs: -18, bands: { lowMid: 0.55, bass: 0.35, mid: 0.08, high: 0.02 } });
  const l = listen(report([
    { label: 'intro', t: muddy, from: 0, to: 8 },
    { label: 'verse', t: tone(), from: 8, to: 16 },
    { label: 'outro', t: muddy, from: 16, to: 24 },
  ], tone({ width: 0 })))!;
  expect(l.findings.map((f) => f.kind)).toEqual(['muddy', 'narrow']);
  expect(l.findings[0]).toMatchObject({ sections: [0, 2], band: 'lowMid', weight: 'fix' });
  expect(l.findings[0].says).toContain('in the intro and outro');
  expect(l.findings[0].fix).toMatch(/200 Hz/);
});

test('bass-heavy, harsh, squashed peaks and no build are found; loudness itself never is (playback levels it)', () => {
  const kinds = (r: AnalysisReport) => listen(r)!.findings.map((f) => f.kind);
  expect(kinds(report([{ label: 'drop', t: tone({ bands: { bass: 0.9, lowMid: 0.07, mid: 0.02, high: 0.01 } }), from: 0, to: 8 }]))).toContain('bassHeavy');
  expect(kinds(report([{ label: 'a', t: tone({ bands: { high: 0.4 } }), from: 0, to: 8 }]))).toContain('harsh');
  // -26 LUFS with peaks at -1 dBFS: levelled to -14, the peaks are 12 dB over the ceiling: they get squashed
  expect(kinds(report([{ label: 'a', t: tone(), from: 0, to: 8 }], tone({ lufs: -26 })))).toEqual(['clipping']);
  // loud (-6 LUFS, peaks at +5 dBFS, raw): turned down by 8 dB, the peaks fit: nothing to fix
  expect(kinds({ ...report([{ label: 'a', t: tone(), from: 0, to: 8, clipped: 4000 }], tone({ lufs: -6 })), peakDb: 5 })).toEqual([]);
  expect(kinds(report(['a', 'b', 'c'].map((label, i) => ({ label, t: tone({ lufs: -13 }), from: i * 8, to: i * 8 + 8 }))))).toContain('noBuild');
});

test('the readout gives the model the numbers, the findings and how to fix each', () => {
  const r = report([{ label: 'drop', t: tone({ bands: { bass: 0.9, lowMid: 0.07, mid: 0.02, high: 0.01 } }), from: 0, to: 8 }]);
  const text = formatListen(listen(r)!, r);
  expect(text).toMatch(/don't repeat the numbers/);
  expect(text).toMatch(/1\. \[fix\] whole track: The bass is 90%/);
  expect(text).toMatch(/How: lower \.gain\(\) on the bass/);
});

test('the card: section names are escaped, findings are numbered, the alt text says it all', () => {
  const r = report([
    { label: '<script>alert(1)</script>', t: tone({ bands: { bass: 0.9, lowMid: 0.07, mid: 0.02, high: 0.01 } }), from: 0, to: 8 },
    { label: 'b&b', t: tone(), from: 8, to: 16 },
  ]);
  const { svg, alt } = listenCard(listen(r)!);
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
  expect(svg).not.toContain('<script');
  expect(svg).toContain('b&amp;b');
  expect(svg).toContain('url(#hatch)');   // the bass layer at fault is marked
  expect(alt).toMatch(/^What Shawarma heard: -14 LUFS over 2 sections\. 1\. The bass is 90%/);
});

test('wrap keeps words whole', () => {
  expect(wrap('one two three four', 9)).toEqual(['one two', 'three', 'four']);
});

test('real songs: the templates pass clean; songs made boomy, harsh or muddy are caught; loud or clipping ones are levelled, not reported', () => {
  const kinds = (r: unknown) => listen(r as AnalysisReport)!.findings.map((f) => f.kind);
  for (const [id, r] of Object.entries(fixtures.good)) expect([id, kinds(r)]).toEqual([id, []]);
  expect(kinds(fixtures.bad.boomy)).toEqual(['bassHeavy']);
  expect(kinds(fixtures.bad.harsh)).toEqual(['harsh', 'narrow']);
  expect(kinds(fixtures.bad.muddy)).toEqual(['muddy']);
  expect(kinds(fixtures.bad.clipping)).toEqual([]);
});
