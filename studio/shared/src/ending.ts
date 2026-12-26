// The end of a track made to an exact length (fit.ts): the last bar is followed by one held home chord, with a drum hit
// under it when drums play there, and it rings out before the file ends. By rule, no AI call: the notes come from the
// track's own key, and each sound keeps the settings its part has in the code (gain, filter, room, drum kit), so the
// end sounds like the band that played the track.
import * as walk from 'acorn-walk';
import type * as acorn from 'acorn';
import { parseProgram } from './ast';
import { trackKey } from './gameFiles';
import { isPitchedSound } from './harmony.mjs';
import type { NoteRow } from './partsPack';

type Node = acorn.Node & { [k: string]: any };

/** One sound of the ending: the notes it holds (none: a drum hit) and its part's own settings, as code. */
export interface EndVoice { sound: string; notes: number[]; chain: string }

/** A sound the code can name in a plain string. */
const PLAIN = /^[a-z][\w]*(?::\d+)?$/i;
/** Sounds with a tune that never belong in a last chord: words, noise, whooshes and hits. */
const NOT_A_VOICE = /voice_words|noise|wind|rain|fx|riser|sweep|reverse|gun|seashore|applause|helicopter|telephone|bird|breath/i;
/** Settings carried over from the part: plain numbers, and the drum kit. */
const KEEP = new Set(['gain', 'velocity', 'lpf', 'cutoff', 'hpf', 'lpq', 'resonance', 'room', 'roomsize', 'size', 'pan', 'shape', 'postgain', 'detune', 'fmh', 'fm', 'fmi']);
/** A gain the code does not write as a number (it moves): this one. */
const USUAL_GAIN = 0.4;
/** A longer or wetter room would still ring when the file ends. */
const MAX_ROOM = 0.35;

const mod12 = (x: number) => ((x % 12) + 12) % 12;
const num = (x: number) => String(Number(x.toFixed(3)));
const base = (sound: string) => sound.split(':')[0];

/** The settings of the part that plays `sound`: what the chain around the sound's own name says, the outer one winning. */
export function soundChain(code: string, sound: string): string {
  const ast = parseProgram(code);
  const set = new Map<string, string>();
  if (ast) {
    // `bank` and the name can be written apart ("bd" with .bank("909")) or as one word ("909_bd")
    const name = new RegExp(`(?:^|[^\\w])${base(sound).replace(/[^\w]/g, '')}(?![\\w])`, 'i');
    let done = false;
    walk.fullAncestor(ast as Node, (n: acorn.Node, _state: unknown, up: acorn.Node[]) => {
      const x = n as Node;
      if (done) return;
      const text = x.type === 'Literal' && typeof x.value === 'string' ? x.value : x.type === 'TemplateLiteral' ? code.slice(x.start, x.end) : null;
      if (text === null || !name.test(text)) return;
      done = true;
      for (const a of [...(up as Node[])].reverse()) {
        if (a.type !== 'CallExpression' || a.callee.type !== 'MemberExpression' || a.callee.computed || a.arguments.length !== 1) continue;
        const key = a.callee.property.name as string;
        const arg = a.arguments[0] as Node;
        if (key === 'bank' && arg.type === 'Literal' && /^[\w]+$/.test(String(arg.value))) set.set('bank', JSON.stringify(arg.value));
        if (!KEEP.has(key)) continue;
        const said = arg.type === 'Literal' ? arg.value : null;
        const value = typeof said === 'number' ? said : typeof said === 'string' && /^\s*[\d.]+\s*$/.test(said) ? Number(said) : null;
        if (value !== null && Number.isFinite(value)) set.set(key, num(key === 'room' ? Math.min(MAX_ROOM, value) : value));
        else if (key === 'gain') {
          const all = typeof said === 'string' ? (said.match(/(?<![@*/!])\d*\.\d+|\b1\b/g) ?? []).map(Number).filter((v) => v > 0 && v <= 1.5) : [];
          set.set('gain', num(all.length ? Math.max(...all) : USUAL_GAIN));
        }
      }
    });
  }
  if (!set.has('gain')) set.set('gain', num(USUAL_GAIN));
  if (set.has('roomsize') || set.has('size')) { set.delete('roomsize'); set.delete('size'); set.set('roomsize', '2'); }
  return [...set].map(([k, v]) => `.${k}(${v})`).join('');
}

/** How much of the track each pitch class gets, weighted by length. */
function weights(rows: readonly NoteRow[]): (pc: number) => number {
  const by = new Map<number, number>();
  let sum = 0;
  for (const [a, b, midi] of rows) { const w = Math.min(1, Math.max(1 / 16, b - a)); const pc = Math.round(mod12(midi!) * 2) / 2 % 12; by.set(pc, (by.get(pc) ?? 0) + w); sum += w; }
  return (pc) => (by.get(mod12(pc)) ?? 0) / (sum || 1);
}

/** The home chord as semitones above the tonic: with the track's own third, or open when the third is a quarter tone or never played. */
export function homeChord(rows: readonly NoteRow[], tonic: number): number[] {
  const share = weights(rows);
  const [flat, half, sharp] = [share(tonic + 3), share(tonic + 3.5), share(tonic + 4)];
  const quarters = Array.from({ length: 12 }, (_, i) => share(i + 0.5)).reduce((a, b) => a + b, 0);
  if (half > 0 || quarters > 0.03 || Math.max(flat, sharp) < 0.015) return [0, 7];
  return [0, sharp > flat ? 4 : 3, 7];
}

/** The note of `chord` (semitones over `tonic`) nearest to `at`; the home note wins when it is close. */
function nearest(tonic: number, chord: readonly number[], at: number, homeBonus = 0): number {
  let best = at, cost = Infinity;
  for (const c of chord) for (let o = 0; o <= 10; o++) {
    const m = mod12(tonic + c) + o * 12;
    const d = Math.abs(m - at) - (c === 0 ? homeBonus : 0);
    if (d < cost) { cost = d; best = m; }
  }
  return best;
}

/**
 * Who plays the end, and what: `rows` are the track's notes (in its own bars), `from` and `to` the bars of the section
 * it ends with. Empty: nothing in the track can hold a note or hit a drum (the track then ends on its last bar).
 */
export function endVoices(code: string, rows: readonly NoteRow[], from: number, to: number): EndVoice[] {
  const inside = rows.filter((r) => r[0] >= from - 1e-6 && r[0] < to - 1e-6);
  const last = inside.length ? inside : rows;
  const pitchedOf = (all: readonly NoteRow[]) => all.filter((r) => r[2] !== null && r[2]! >= 24 && isPitchedSound(r[3]) && PLAIN.test(r[3]) && !NOT_A_VOICE.test(r[3]));
  const pitched = pitchedOf(rows);
  const here = pitchedOf(last).length ? pitchedOf(last) : pitched;
  const out: EndVoice[] = [];
  if (pitched.length) {
    const tonic = trackKey(code, pitched)!.tonic;
    const chord = homeChord(pitched, tonic);
    const by = new Map<string, NoteRow[]>();
    for (const r of here) by.set(r[3], [...(by.get(r[3]) ?? []), r]);
    const voices = [...by].map(([sound, rs]) => {
      const midi = rs.map((r) => r[2]!).sort((a, b) => a - b);
      const starts = new Set(rs.map((r) => r[0].toFixed(4)));
      const time = rs.reduce((s, r) => s + Math.min(1, r[1] - r[0]), 0);
      return { sound, rs, mid: midi[midi.length >> 1], low: midi[0], high: midi.at(-1)!, poly: rs.length / starts.size, time };
    }).sort((a, b) => a.mid - b.mid);
    const bass = voices[0].mid < 53 ? voices[0] : null;
    const chords = voices.filter((v) => v !== bass && v.poly >= 1.8).sort((a, b) => b.time - a.time)[0] ?? null;
    const lead = voices.filter((v) => v !== bass && v !== chords && v.poly < 1.8).at(-1) ?? null;
    const keep = (sound: string, notes: number[]) => out.push({ sound, notes: [...new Set(notes)].sort((a, b) => a - b), chain: soundChain(code, sound) });
    if (bass) keep(bass.sound, [nearest(tonic, [0], bass.mid)]);
    if (chords) keep(chords.sound, chord.map((c) => nearest(tonic, [c], chords.mid)));
    if (lead) {
      const at = [...lead.rs].sort((a, b) => b[0] - a[0])[0][2]!;
      const land = nearest(tonic, chord, at, 2.5);
      // one instrument alone holds the home note and its fifth
      keep(lead.sound, !bass && !chords ? [land, nearest(tonic, [0], land - 12)] : [land]);
    }
  }
  // the hit: only when drums play where the track ends
  const drums = new Set(last.filter((r) => !isPitchedSound(r[3]) && PLAIN.test(r[3])).map((r) => r[3]));
  const find = (re: RegExp) => [...drums].find((s) => re.test(s));
  const hit = (sound: string, like: string, share = 1) => out.push({ sound, notes: [], chain: soundChain(code, like).replace(/\.gain\(([\d.]+)\)/, (_, g) => `.gain(${num(Number(g) * share)})`) });
  const doum = find(/^(darbuka|riq)_/i);
  const kick = find(/^(?:\d+_)?bd(?::|$)/i);
  if (doum) { hit('darbuka_doum', find(/doum/i) ?? doum); if (find(/^riq_/i)) hit('riq_jingle', find(/^riq_/i)!); } else if (kick) {
    hit(kick, kick);
    const own = find(/^(?:\d+_)?cr(?::|$)/i);
    const chain = soundChain(code, kick);
    // the kits that are known to have a crash: the studio's own, 808 and 909
    if (own) hit(own, own);
    else if (!/\.bank\("(?!808|909)/.test(chain)) hit(kick.replace(/bd(?::\d+)?$/i, 'cr'), kick, 0.45);
  } else if (drums.size) { const any = find(/^(?:conga_low|conga_open|bongo_low|framedrum|lt)/i); if (any) hit(any, any); }
  return out;
}

/** The longest share of the ring a note is held, and let go: the rest of it is the room and silence. */
const HELD = 0.5;
const LET_GO = 0.3;

/** The ending as one pattern of `bars` bars (its length is `seconds`): one hit at the start, then the ring. */
export function endCode(voices: readonly EndVoice[], bars: number, seconds: number): string {
  const release = Math.max(0.15, Math.min(1.4, seconds * LET_GO));
  const lines = voices.map((v) => {
    const slow = `.slow(${num(bars)})`;
    if (!v.notes.length) return `  s("${v.sound}@${HELD * 100} ~@${100 - HELD * 100}")${slow}${v.chain}`;
    const notes = v.notes.map(num).join(',');
    return `  note("[${notes}]@${HELD * 100} ~@${100 - HELD * 100}")${slow}.s("${v.sound}")${v.chain}.clip(1).release(${num(release)})`;
  });
  return `stack(\n${lines.join(',\n')}\n)`;
}

/** The end is a chord that dies away by itself; what a wet room or an echo of the bars before leaves is let go here. */
export const closeSeconds = (length: number) => Math.min(0.6, length * 0.05);
/** The last moments of a file of `length` seconds go to zero, so its end is never a click. In place. */
export function closeEnd(channels: readonly Float32Array[], sampleRate: number): void {
  closeChunk(channels, 0, channels[0]?.length ?? 0, sampleRate);
}
/** The same for a file that is made in pieces: this piece starts at frame `start` of `total`. In place. */
export function closeChunk(channels: readonly Float32Array[], start: number, total: number, sampleRate: number): void {
  const n = Math.min(total, Math.round(closeSeconds(total / sampleRate) * sampleRate));
  for (const c of channels) {
    for (let i = Math.max(0, total - n - start); i < c.length; i++) {
      const left = total - (start + i) - 1;   // frames still to come after this one
      c[i] *= left <= 0 ? 0 : 0.5 - 0.5 * Math.cos((Math.PI * left) / n);
    }
  }
}
