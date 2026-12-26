// What a track's notes say, for the rating (rate/score.ts): read from the check service's note list, so it needs no
// render. One cycle is one bar, as everywhere in the engine. Pure.
import { flams, isPitchedSound, partPeriod } from '@shawarma/shared';
import type { CheckNote } from '../check/client';

export interface NoteSection { start: number; cycles: number; label?: string }
export interface NoteFeatures {
  bars: number;
  barSec: number;
  parts: { sound: string; pitched: boolean; notes: number; low: number; high: number; pitches: number; mono: number; period: number }[];
  /** Share of the pitched playing time on notes outside the best-fitting scale of their section (0-1). */
  offScale: number;
  /** Time-weighted roughness of different parts' notes sounding together (0 = none, 1 = a semitone all the time). */
  clash: number;
  clashPairs: { low: string; high: string; share: number }[];
  /** Share of the pitched time with two notes under C3 closer than a fourth. */
  lowMud: number;
  /** Different harmonies (sets of pitch classes a bar holds) and how many bars change them. */
  harmonies: number;
  harmonyMoves: number;
  /** Share of all hits that land 8-40 ms off another part's hit. */
  flam: number;
  hitsPerBeat: number;
  hasDrums: boolean;
  /** Different drum bars over drum bars, capped by what a groove needs (see score.ts). */
  drumBars: number; drumPatterns: number;
  /** Share of drum hits off the beat, and the spread of the drums' loudness (standard deviation over mean). */
  offBeat: number; drumDynamics: number;
  /** The pitched part with the highest usual level (the median of its notes' gain): shipped tracks stay under 0.6. */
  loudest: { sound: string; level: number } | null;
  /** Up to eight bars in words, each part's notes in it, from the first bar where most parts play: for the judge. */
  played: string[];
  /** Whether a part sings: one note at a time, five or more pitches, around or above middle C. */
  melody: { sound: string; pitches: number; range: number; leaps: number; restShare: number } | null;
  /** Bars whose notes differ from every bar before, and the longest stretch of bars with nothing new (seconds). */
  newBars: number;
  longestSameSec: number;
  sections: { label: string; bars: number; parts: string[]; hitsPerBar: number }[];
  /** Mean share of parts that change between neighbouring sections (0-1). */
  sectionContrast: number;
  /** The longest run of bars inside the track in which no note starts or sounds. */
  emptyBars: number;
  /** Sections with no notes at all. */
  emptySections: number;
}

// scales as steps over the tonic, quarter tones included (the maqamat of shared/arabic.ts and the usual Western ones)
const SCALES = [
  [0, 2, 4, 5, 7, 9, 11], [0, 2, 3, 5, 7, 8, 11], [0, 2, 3, 5, 7, 9, 11], [0, 1, 4, 5, 7, 8, 10], [0, 3, 5, 6, 7, 10],
  [0, 2, 3.5, 5, 7, 9, 10.5], [0, 1.5, 3, 5, 7, 8, 10], [0, 1.5, 3, 4, 7, 8, 10],
];
const pc = (m: number) => ((Math.round(m * 2) / 2 % 12) + 12) % 12;

/** Share of `weight` outside the best scale. */
function offBestScale(weight: Map<number, number>): number {
  const total = [...weight.values()].reduce((a, b) => a + b, 0);
  if (!total) return 0;
  let best = 0;
  for (let t = 0; t < 12; t += 0.5) for (const s of SCALES) {
    let inside = 0;
    for (const step of s) inside += weight.get((t + step) % 12) ?? 0;
    best = Math.max(best, inside);
  }
  return 1 - best / total;
}

/** How rough two notes sound together, by their distance in semitones (0 = not). */
export function roughness(a: number, b: number): number {
  const d = Math.round(Math.abs(a - b) * 2) / 2;
  if (d === 0) return 0;
  const iv = d % 12;
  if (iv === 0.5 || iv === 11.5 || iv === 10.5 && Math.abs(d % 1) === 0.5) return 1;
  if (d === 1) return 1;
  if (d === 13) return 0.6;
  if (iv === 1) return 0.3;
  if (d === 11) return 0.25;
  return 0;
}

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const nameOf = (m: number) => { const k = Math.floor(m + 0.25); return `${NAMES[((k % 12) + 12) % 12]}${Math.floor(k / 12) - 1}${m - k > 0.25 ? '+quarter' : ''}`; };

const key = (n: CheckNote, a: number) => `${n[3]}|${n[2] ?? ''}|${(n[0] - a).toFixed(3)}`;

export function measureNotes(notes: readonly CheckNote[], cps: number, bars: number, sections: readonly NoteSection[] = []): NoteFeatures {
  const barSec = 1 / cps;
  const secs = sections.length ? sections : [{ start: 0, cycles: bars, label: '' }];
  const sounds = [...new Set(notes.map((n) => n[3]))];
  const pitched = (n: CheckNote): n is [number, number, number, string, number] => typeof n[2] === 'number' && n[2] >= 20 && isPitchedSound(n[3]);
  const parts = sounds.map((sound) => {
    const mine = notes.filter((n) => n[3] === sound);
    const p = mine.filter(pitched);
    const starts = new Set(p.map((n) => n[0].toFixed(3)));
    return {
      sound, pitched: p.length > 0, notes: mine.length, low: p.length ? Math.min(...p.map((n) => n[2])) : 0, high: p.length ? Math.max(...p.map((n) => n[2])) : 0,
      pitches: new Set(p.map((n) => n[2])).size, mono: p.length ? starts.size / p.length : 0, period: p.length ? partPeriod(p, sound, 0, bars) : 0,
    };
  });

  // harmony, per section: the scale, the roughness between parts, crowding low down
  let offSum = 0, offW = 0, rough = 0, together = 0, mud = 0, sounding = 0;
  const pairs = new Map<string, number>();
  const STEP = 1 / 16;
  for (const s of secs) {
    const mine = notes.filter(pitched).filter((n) => n[0] >= s.start - 1e-6 && n[0] < s.start + s.cycles - 1e-6);
    const weight = new Map<number, number>();
    let w = 0;
    // a held note counts by its length, up to a bar: a drone does not outvote the tune
    for (const n of mine) { const d = Math.min(1, n[1] - n[0]) * Math.min(1, n[4] * 2); weight.set(pc(n[2]), (weight.get(pc(n[2])) ?? 0) + d); w += d; }
    offSum += offBestScale(weight) * w; offW += w;
  }
  const sorted = notes.filter(pitched).sort((a, b) => a[0] - b[0]);
  let at = 0;
  let live: typeof sorted = [];
  for (let k = 0; k < bars / STEP; k++) {
    const t = (k + 0.5) * STEP;
    while (at < sorted.length && sorted[at][0] <= t) live.push(sorted[at++]);
    live = live.filter((n) => n[1] > t);
    if (!live.length) continue;
    sounding++;
    if (live.some((x, i) => live.some((y, j) => j > i && x[2] < 48 && y[2] < 48 && x[2] !== y[2] && Math.abs(x[2] - y[2]) < 5))) mud++;
    if (new Set(live.map((n) => n[3])).size < 2) continue;
    together++;
    let worst = 0, who = '';
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const x = live[i], y = live[j];
      if (x[3] === y[3]) continue;
      const r = roughness(x[2], y[2]);
      if (r > worst) { worst = r; who = x[2] <= y[2] ? `${x[3]}|${y[3]}` : `${y[3]}|${x[3]}`; }
    }
    rough += worst;
    if (worst >= 0.5) pairs.set(who, (pairs.get(who) ?? 0) + 1);
  }

  // each bar's harmony (its pitch classes) and everything it plays
  const seen = new Set<string>(), chords = new Set<string>();
  let moves = 0, lastChord = '', newBars = 0, run = 0, longest = 0;
  const byBar: CheckNote[][] = Array.from({ length: Math.max(1, Math.ceil(bars - 1e-6)) }, () => []);
  for (const n of notes) byBar[Math.floor(n[0] + 1e-6)]?.push(n);
  byBar.forEach((b, i) => {
    const c = [...new Set(b.filter(pitched).map((n) => pc(n[2])))].sort((x, y) => x - y).join(',');
    if (c) { chords.add(c); if (lastChord && c !== lastChord) moves++; lastChord = c; }
    const k = b.map((n) => key(n, i)).sort().join(' ');
    if (seen.has(k)) { run++; } else { seen.add(k); newBars++; run = 0; }
    longest = Math.max(longest, run);
  });

  // a hole: bars between the first and the last note that nothing starts in or rings through
  const plays = byBar.map((b, i) => b.length > 0 || notes.some((n) => n[0] < i && n[1] > i + 0.5));
  let hole = 0, holes = 0;
  for (let i = plays.indexOf(true); i >= 0 && i <= plays.lastIndexOf(true); i++) { hole = plays[i] ? 0 : hole + 1; holes = Math.max(holes, hole); }

  const loudest = sounds.flatMap((sound) => {
    const v = notes.filter((n) => n[3] === sound && pitched(n)).map((n) => n[4]).sort((a, b) => a - b);
    return v.length ? [{ sound, level: v[Math.floor(v.length / 2)] }] : [];
  }).sort((a, b) => b.level - a.level)[0] ?? null;
  const full = byBar.map((b) => new Set(b.filter(pitched).map((n) => n[3])).size);
  const start = Math.max(0, full.indexOf(Math.max(...full)));
  const played = byBar.slice(start, start + 8).flatMap((b, i) => {
    const at = start + i;
    const said = parts.filter((p) => p.pitched).flatMap((p) => {
      const mine = [...new Set(b.filter(pitched).filter((n) => n[3] === p.sound).map((n) => n[2]))].slice(0, 10);
      const held = mine.length ? [] : [...new Set(notes.filter(pitched).filter((n) => n[3] === p.sound && n[0] < at && n[1] > at + 0.25).map((n) => n[2]))].slice(0, 6);
      return mine.length ? [`${p.sound} ${mine.map(nameOf).join(' ')}`] : held.length ? [`${p.sound} holds ${held.map(nameOf).join(' ')}`] : [];
    });
    return said.length ? [`bar ${at + 1}: ${said.join(' | ')}`] : [];
  });

  const drums = notes.filter((n) => !pitched(n));
  const drumByBar = byBar.map((b, i) => b.filter((n) => !pitched(n)).map((n) => key(n, i)).sort().join(' ')).filter(Boolean);
  // the loudness spread inside each drum sound, not between them (a loud kick and soft hats are no dynamics)
  const spread = [...new Set(drums.map((n) => n[3]))].map((s) => {
    const v = drums.filter((n) => n[3] === s).map((n) => n[4]);
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    return { n: v.length, cv: m ? Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) / m : 0 };
  });
  const off = drums.filter((n) => { const f = (n[0] * 4) % 1; return Math.min(f, 1 - f) > 0.05; }).length;
  const fl = flams(notes, cps);
  const hits = fl.reduce((s, f) => s + f.onsets, 0);

  const tune = parts.filter((p) => p.pitched && p.mono > 0.85 && p.pitches >= 5 && (p.low + p.high) / 2 >= 58).sort((a, b) => b.pitches - a.pitches)[0];
  let melody: NoteFeatures['melody'] = null;
  if (tune) {
    const m = notes.filter((n) => n[3] === tune.sound).filter(pitched).sort((a, b) => a[0] - b[0]);
    const steps = m.slice(1).map((n, i) => Math.abs(n[2] - m[i][2]));
    const first = m[0][0], end = m[m.length - 1][1];
    melody = { sound: tune.sound, pitches: tune.pitches, range: tune.high - tune.low, leaps: steps.length ? steps.filter((x) => x > 7).length / steps.length : 0, restShare: Math.max(0, 1 - m.reduce((s, n) => s + n[1] - n[0], 0) / Math.max(1e-6, end - first)) };
  }

  const secOut = secs.map((s) => {
    const mine = notes.filter((n) => n[0] >= s.start - 1e-6 && n[0] < s.start + s.cycles - 1e-6);
    return { label: s.label ?? '', bars: s.cycles, parts: [...new Set(mine.map((n) => n[3]))], hitsPerBar: s.cycles ? mine.length / s.cycles : 0 };
  });
  const contrast = secOut.slice(1).map((s, i) => {
    const a = new Set(secOut[i].parts), b = new Set(s.parts);
    const all = new Set([...a, ...b]);
    const both = [...a].filter((x) => b.has(x)).length;
    const parts = all.size ? 1 - both / all.size : 0;
    const dens = Math.abs(s.hitsPerBar - secOut[i].hitsPerBar) / Math.max(1, s.hitsPerBar, secOut[i].hitsPerBar);
    return Math.max(parts, dens * 0.7);
  });
  return {
    bars, barSec, parts,
    offScale: offW ? offSum / offW : 0, clash: together ? rough / together : 0,
    clashPairs: [...pairs].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => { const [low, high] = k.split('|'); return { low, high, share: n / together }; }),
    lowMud: sounding ? mud / sounding : 0, harmonies: chords.size, harmonyMoves: moves,
    flam: hits ? fl.reduce((s, f) => s + f.flams, 0) / hits : 0, hitsPerBeat: bars ? new Set(notes.map((n) => n[0].toFixed(3))).size / (bars * 4) : 0,
    hasDrums: drums.length > 0, drumBars: drumByBar.length, drumPatterns: new Set(drumByBar).size, offBeat: drums.length ? off / drums.length : 0,
    drumDynamics: drums.length ? spread.reduce((s, x) => s + x.cv * x.n, 0) / drums.length : 0,
    loudest, played, melody, newBars, longestSameSec: longest * barSec, sections: secOut,
    sectionContrast: contrast.length ? contrast.reduce((a, b) => a + b, 0) / contrast.length : 0, emptyBars: holes, emptySections: secOut.filter((s) => s.parts.length === 0).length,
  };
}
