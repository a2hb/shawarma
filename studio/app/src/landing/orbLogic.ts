// The home page's orb as plain rules (landing/Orb.tsx draws it, landing/orbPlay.ts brings it to life): its rings are a
// track's own notes, one ring for each part and one turn for four bars, and its edge says how much of the track plays.
// The example is "The long road", the track of public/game: its notes stand here, its three layers are the files there.
// No browser imports: the prerender, the scripts and the tests all use this.

/** The three levels, by number: calm, tense, fight (the words: site.orb.*). */
export type Level = 0 | 1 | 2;
export const LEVELS = ['calm', 'tense', 'fight'] as const;
/** Where the edge rests at each level, in the drawing's units (the orb is 1000 wide). */
export const LEVEL_RADIUS = [200, 372, 486] as const;
export const PULL_MIN = 170;
export const PULL_MAX = 492;
export const clampPull = (r: number) => Math.max(PULL_MIN, Math.min(PULL_MAX, r));
/** The level an edge at `r` reaches. */
export const pullLevel = (r: number): Level => (r > 432 ? 2 : r > 288 ? 1 : 0);

export type PartKind = 'chords' | 'melody' | 'bass' | 'drums';
/** A note on a ring: where it starts and how long it is, in turns; `weight` for a hit: 0 light, 1 middle, 2 heavy. */
export interface RingNote { at: number; len: number; pitch: number | null; weight?: 0 | 1 | 2 }
export interface RingPart { id: string; level: Level; kind: PartKind; notes: readonly RingNote[] }

/** The example's loop: 443077 samples at 48000 (public/game/track.json), four bars. */
export const LOOP_SEC = 443077 / 48000;
export const ROAD_NAME = 'The long road';

const MIDI: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** "bb4" as a number. */
export const midi = (n: string) => { const m = /^([a-g])([b#]?)(\d)$/.exec(n)!; return MIDI[m[1]] + (m[2] === 'b' ? -1 : m[2] === '#' ? 1 : 0) + 12 * (Number(m[3]) + 1); };
const BARS = [0, 1, 2, 3];
/** Notes in even steps, `per` to a bar; null: a rest. */
export const steps = (bars: readonly (readonly (string | null)[])[]): RingNote[] =>
  bars.flatMap((bar, b) => bar.flatMap((n, i) => (n === null ? [] : [{ at: (b + i / bar.length) / 4, len: 1 / bar.length / 4, pitch: midi(n) }])));
/** Hits at the same places of every bar. */
export const hits = (places: readonly number[], weight: 0 | 1 | 2): RingNote[] => BARS.flatMap((b) => places.map((p) => ({ at: (b + p) / 4, len: 0, pitch: null, weight })));

const A = ['a4', 'd5', 'f5', 'e5', 'd5', 'f5', 'bb5', 'a5'], B = ['c5', 'f5', 'a5', 'g5', 'g5', 'e5', 'c5', 'e5'];
/** The example's parts, each with the level it joins at (as planLayers put them: public/game's calm, tense and fight). */
export const ROAD: readonly RingPart[] = [
  { id: 'pad', level: 0, kind: 'chords', notes: steps([['f4'], ['f4'], ['f4'], ['e4']]) },
  { id: 'lead', level: 1, kind: 'melody', notes: steps([A, B, A, B]) },
  { id: 'low', level: 1, kind: 'bass', notes: steps(BARS.map(() => ['d2', 'bb1', 'f2', 'c2'])) },
  { id: 'drums', level: 2, kind: 'drums', notes: [...hits([0, 0.625], 2), ...hits([0.25, 0.75], 1), ...hits([0, 1, 2, 3, 4, 5, 6, 7].map((i) => i / 8), 0)] },
];

/** The parts that come in when the level goes from `heard` to `level`. */
export const joining = (parts: readonly { id: string; level: Level }[], heard: number, level: number): string[] => parts.filter((p) => p.level > heard && p.level <= level).map((p) => p.id);

/** The room of each level between the button and the edge; without levels, one room for all. */
const BANDS: Record<Level, [number, number]> = { 0: [112, 188], 1: [220, 372], 2: [392, 472] };
const WHOLE: [number, number] = [112, 472];
export interface RingGroup { id: string; level: Level; kind: PartKind; inner: number; outer: number; notes: readonly RingNote[] }
/** Each part's lane: the parts of a level share its room. */
export function ringGroups(parts: readonly RingPart[], leveled = true): RingGroup[] {
  return parts.map((p) => {
    const mates = leveled ? parts.filter((x) => x.level === p.level) : parts;
    const [from, to] = leveled ? BANDS[p.level] : WHOLE;
    const lane = (to - from) / mates.length;
    const inner = from + lane * mates.indexOf(p);
    return { id: p.id, level: p.level, kind: p.kind, inner, outer: inner + lane, notes: p.notes };
  });
}

const at = (r: number, turn: number): [string, string] => { const a = (turn - 0.25) * 2 * Math.PI; return [(500 + r * Math.cos(a)).toFixed(1), (500 + r * Math.sin(a)).toFixed(1)]; };
const STROKE: Record<PartKind, number> = { chords: 0.26, melody: 0.15, bass: 0.29, drums: 0 };
/** How far a part's notes move with their pitch, of the room beside the stroke. */
const SWING: Record<PartKind, number> = { chords: 0, melody: 0.9, bass: 0.25, drums: 0 };
const HIT_SIZE = [0.0625, 0.125, 0.175], HIT_AT = [0.3, 0.05, -0.225];

/** The rings as SVG: a group for each part, a stroke or a dot for each note (data-at: where in the turn). `lanes`: each with its whole lane under it, to point at. */
export function ringsSvg(parts: readonly RingPart[], leveled = true, lanes = false): string {
  return ringGroups(parts, leveled).map((g) => {
    const lane = g.outer - g.inner, mid = (g.inner + g.outer) / 2, stroke = Math.min(24, lane * STROKE[g.kind]);
    const pitches = g.notes.flatMap((n) => (n.pitch === null ? [] : [n.pitch]));
    const low = Math.min(...pitches), high = Math.max(...pitches);
    const marks = g.notes.map((n) => {
      const place = `class="nt" data-at="${Number(n.at.toFixed(4))}"`;
      if (g.kind === 'drums' || n.pitch === null) {
        const w = n.weight ?? 1;
        const [x, y] = at(mid + lane * HIT_AT[w], n.at + 0.004);
        return `<circle ${place} cx="${x}" cy="${y}" r="${(Math.min(80, lane) * HIT_SIZE[w]).toFixed(1)}"/>`;
      }
      const swing = high > low ? ((n.pitch - low) / (high - low) - 0.5) * (lane - stroke) * SWING[g.kind] : 0;
      const r = Math.round((mid + swing) * 10) / 10;
      // a little air before and after, so two notes read as two
      const from = n.at + 0.004, len = Math.max(0.004, Math.min(0.99, n.len - 0.012));
      const [x, y] = at(r, from), [u, v] = at(r, from + len);
      return `<path ${place} d="M${x} ${y}A${r} ${r} 0 ${len > 0.5 ? 1 : 0} 1 ${u} ${v}"/>`;
    }).join('');
    return `<g data-part="${g.id.replace(/[^\w-]/g, '')}" data-lv="${g.level}" data-kind="${g.kind}" stroke-width="${stroke.toFixed(1)}">${lanes ? `<circle class="lane" cx="500" cy="500" r="${mid.toFixed(1)}" stroke-width="${lane.toFixed(1)}"/>` : ''}${marks}</g>`;
  }).join('');
}

/** How long a note stays lit after the hand reached it, in turns. */
export const NOTE_NEAR = 0.022;
/** Whether the hand (`now`, in turns) has just reached a note at `noteAt`. */
export const isHit = (now: number, noteAt: number) => (((now - noteAt) % 1) + 1) % 1 < NOTE_NEAR;
