// The parts pack (Downloads, "Get the parts"): one zip with each part of a track as its own WAV, the whole track,
// a MIDI file of the notes, one WAV that repeats with no gap, and credits.txt. This file is the pack's plain rules,
// shared by the server (which makes it: server/src/render/partsPack.ts) and the app (which lists what will be in
// it): the file names, the code that plays one part alone, which bars the loop file holds, the MIDI bytes and the
// words of credits.txt. Nothing here runs a track or touches a file.
import { RIGHTS_ANSWER } from './rights';
import { muteParts, songParts, type SongPart } from './parts';
import { GM_SOUNDFONT_CREDIT, soundPacksFor, type SoundCredit, type SoundPackSet } from './soundPacks';
import type { SongMap } from './types';

/** Most parts a pack holds: a track with more is refused (each part is one more run of the whole track). */
export const PACK_MAX_PARTS = 12;
/** Longest track a pack is made for, in seconds. */
export const PACK_MAX_SECONDS = 180;
/** Longest loop file, in seconds: a longer section gives its first bars. */
export const PACK_LOOP_MAX_SECONDS = 60;
/** Cycles played for a track with no sections (the app's fixed length, export/range.ts). */
export const PACK_FALLBACK_CYCLES = 8;

// ---- file names -----------------------------------------------------------------------------------------------------

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/;
const STEM_MAX = 40;

/**
 * A name as a piece of a file name: its letters and digits in any script (Arabic stays Arabic), the words of a
 * code name apart ("oudMelody": "oud-melody"), everything else "-". Never a dot, a slash or an empty name, so it
 * cannot leave its folder or hide; names Windows keeps for itself get `fallback` in front.
 */
export function packFileStem(name: string, fallback: string): string {
  const words = name.normalize('NFC')
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^[-\p{M}]+|-+$/gu, '');
  const cut = [...words].slice(0, STEM_MAX).join('').replace(/-+$/, '');
  if (!cut) return fallback;
  return RESERVED.test(cut) ? `${fallback}-${cut}` : cut;
}

export type PackFileKind = 'part' | 'mix' | 'midi' | 'loop' | 'credits';
export interface PackFile { file: string; kind: PackFileKind; /** A part file: the part's id (parts.ts) and its name in the code. */ partId?: string; partName?: string; sound?: string }
export interface PackPlan {
  /** The zip's name, `<track>-parts.zip`. */
  zip: string;
  /** The track's name as a file-name piece. */
  stem: string;
  /** The parts, in the track's order, each with its file. */
  parts: (SongPart & { file: string })[];
  /** Every file of the zip, in the order the card lists them. */
  files: PackFile[];
  /** How many parts the track has when that is more than a pack holds; else null. */
  tooMany: number | null;
}

/**
 * What a pack of this track holds: one WAV per part (none for a track that is one part), the whole track, the MIDI
 * file (unless `midi` is false), the loop file and credits.txt. File names are unique whatever the names in the code.
 */
export function packPlan(code: string, trackName: string, opts: { midi?: boolean } = {}): PackPlan {
  const stem = packFileStem(trackName, 'track');
  const all = songParts(code);
  const fixed = { mix: `${stem}.wav`, midi: `${stem}.mid`, loop: `${stem}-loop.wav`, credits: 'credits.txt' };
  const taken = new Set(Object.values(fixed));
  const parts = all.slice(0, PACK_MAX_PARTS).map((p, i) => {
    const base = packFileStem(p.name, `part-${i + 1}`);
    let file = `${base}.wav`;
    for (let n = 2; taken.has(file); n++) file = `${base}-${n}.wav`;
    taken.add(file);
    return { ...p, file };
  });
  const files: PackFile[] = [
    ...parts.map((p): PackFile => ({ file: p.file, kind: 'part', partId: p.id, partName: p.name, ...(p.sound ? { sound: p.sound } : {}) })),
    { file: fixed.mix, kind: 'mix' },
    ...(opts.midi === false ? [] : [{ file: fixed.midi, kind: 'midi' } as PackFile]),
    { file: fixed.loop, kind: 'loop' },
    { file: fixed.credits, kind: 'credits' },
  ];
  return { zip: `${stem}-parts.zip`, stem, parts, files, tooMany: all.length > PACK_MAX_PARTS ? all.length : null };
}

/** The track with only this part sounding: every other part muted, the way the player's Mute and Solo do it. */
export function soloCode(code: string, partId: string): string {
  return muteParts(code, new Set(songParts(code).filter((p) => p.id !== partId).map((p) => p.id)));
}

// ---- the loop file --------------------------------------------------------------------------------------------------

export interface LoopPick { startCycle: number; cycles: number; /** The section it comes from; null for a track with no sections. */ section: number | null }

/**
 * Which bars the loop file holds. A track with sections: the section where the most parts play (`plays[part][section]`,
 * parts.ts partLanes); a tie goes to the one with more notes (`counts`, one per section), then to the earlier one;
 * a section with no notes is never picked. Its whole bars from its start, and when that is longer than `maxSeconds`
 * its first 16, 8, 4, 2 or 1 bars. A track with no sections: its fixed length from the start.
 */
export function pickLoop(map: SongMap | null, plays: readonly (readonly boolean[])[], counts: readonly number[], opts: { fallbackCycles?: number; maxSeconds?: number; cps?: number } = {}): LoopPick {
  const maxSeconds = opts.maxSeconds ?? PACK_LOOP_MAX_SECONDS;
  const fit = (cycles: number, cps: number) => {
    let n = Math.max(1, Math.floor(cycles + 1e-9));
    if (n / cps <= maxSeconds) return n;
    for (n = 16; n > 1 && (n > cycles || n / cps > maxSeconds); n /= 2);
    return n;
  };
  if (!map || !map.sections.length) return { startCycle: 0, cycles: fit(opts.fallbackCycles ?? PACK_FALLBACK_CYCLES, opts.cps ?? map?.cps ?? 0.5), section: null };
  const lanes = plays.every((p) => p.length === map.sections.length);
  let best = -1; let bestParts = -1; let bestNotes = -1;
  map.sections.forEach((s, i) => {
    const notes = counts[i] ?? 0;
    if (counts.length === map.sections.length && notes === 0) return;
    const playing = lanes ? plays.filter((p) => p[i]).length : 0;
    if (playing > bestParts || (playing === bestParts && notes > bestNotes)) { best = i; bestParts = playing; bestNotes = notes; }
  });
  const s = map.sections[best < 0 ? 0 : best];
  return { startCycle: s.startCycle, cycles: fit(s.cycles, map.cps), section: s.index };
}

/** The loop file's length in samples: its whole bars at the track's speed, to the nearest sample. */
export const loopFrames = (cycles: number, cps: number, sampleRate: number) => Math.round((cycles / cps) * sampleRate);

// ---- MIDI -----------------------------------------------------------------------------------------------------------

/**
 * One note as the track's engine gives it (the check service's /notes): where it starts and ends in cycles, its key
 * as a MIDI number when the engine has a pitch for it (it may fall between two keys), the sound's name, and how
 * loud from 0 to 1.
 */
export type NoteRow = [begin: number, end: number, midi: number | null, sound: string, velocity: number];
export interface MidiNote { begin: number; end: number; midi: number; velocity: number; channel: number }
export interface MidiTrack { name: string; notes: MidiNote[] }

/** The drum channel (10 for people, 9 in the file) and the standard keys of the drum sounds a track names. */
const DRUM_CHANNEL = 9;
const DRUM_KEYS: Record<string, number> = { bd: 36, rim: 37, sd: 38, cp: 39, lt: 45, tom: 45, hh: 42, oh: 46, mt: 47, cr: 49, ht: 50, rd: 51, cb: 56, sh: 82 };
/** A hit with no pitch that is not one of those (a darbuka, a voice): every one on this key, in its part's track. */
const HIT_KEY = 60;

/**
 * The parts' notes as MIDI tracks, one per part. A note with a pitch keeps it, on the nearest key (`rounded` counts
 * the notes that were between two keys: MIDI has no quarter tones); a drum sound goes to the drum channel on its
 * standard key; any other hit with no pitch goes to middle C in its part's own track. A part with no notes gives
 * no track.
 */
export function midiTracks(parts: readonly { name: string; rows: readonly NoteRow[] }[]): { tracks: MidiTrack[]; rounded: number } {
  let rounded = 0;
  let next = 0;
  const tracks: MidiTrack[] = [];
  for (const p of parts) {
    if (!p.rows.length) continue;
    const channel = next % 15 >= DRUM_CHANNEL ? (next % 15) + 1 : next % 15;
    next++;
    const notes = p.rows.map(([begin, end, midi, sound, v]): MidiNote => {
      const velocity = Math.min(127, Math.max(1, Math.round((Number.isFinite(v) ? v : 1) * 100)));
      if (midi !== null && Number.isFinite(midi)) {
        const key = Math.min(127, Math.max(0, Math.round(midi)));
        if (Math.abs(midi - key) > 0.01) rounded++;
        return { begin, end, midi: key, velocity, channel };
      }
      const drum = DRUM_KEYS[sound.split(':')[0].split('_').pop() ?? ''];
      return drum !== undefined ? { begin, end, midi: drum, velocity, channel: DRUM_CHANNEL } : { begin, end, midi: HIT_KEY, velocity, channel };
    });
    tracks.push({ name: p.name, notes });
  }
  return { tracks, rounded };
}

/** Ticks in a quarter note. A cycle is one bar of four beats, as the app counts speed (26 cycles a minute: 104 BPM). */
const PPQ = 480;
const BEATS = 4;

const varLen = (n: number): number[] => {
  const out = [n & 0x7f];
  for (n = Math.floor(n / 128); n > 0; n = Math.floor(n / 128)) out.unshift((n & 0x7f) | 0x80);
  return out;
};
const text = (s: string) => [...new TextEncoder().encode(s.slice(0, 120))];
const chunk = (id: string, body: number[]): number[] => [...id].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 0xff, (body.length >>> 16) & 0xff, (body.length >>> 8) & 0xff, body.length & 0xff], body);

/**
 * A standard MIDI file (format 1): a first track with the title, 4/4 and the speed (`cps` cycles a second, four
 * beats a cycle), then one track per part. Times are whole ticks from the cycle (480 a beat); a note is at least
 * one tick long and ends by `cycles`, the track's length.
 */
export function midiFile(tracks: readonly MidiTrack[], o: { cps: number; title: string; cycles: number }): Uint8Array {
  const tick = (cycle: number) => Math.max(0, Math.round(cycle * BEATS * PPQ));
  const last = tick(o.cycles);
  const usPerBeat = Math.min(0xffffff, Math.max(1, Math.round(1e6 / (o.cps * BEATS))));
  const head = [0, 0xff, 0x03, ...varLen(text(o.title).length), ...text(o.title),
    0, 0xff, 0x58, 4, BEATS, 2, 24, 8,
    0, 0xff, 0x51, 3, (usPerBeat >>> 16) & 0xff, (usPerBeat >>> 8) & 0xff, usPerBeat & 0xff,
    ...varLen(last), 0xff, 0x2f, 0];
  const out = chunk('MThd', [0, 1, ((tracks.length + 1) >>> 8) & 0xff, (tracks.length + 1) & 0xff, (PPQ >>> 8) & 0xff, PPQ & 0xff]).concat(chunk('MTrk', head));
  for (const t of tracks) {
    // [tick, order, bytes]: at one tick a note's end comes before the next note's start
    const events: [number, number, number[]][] = [];
    for (const n of t.notes) {
      const on = Math.min(tick(n.begin), Math.max(0, last - 1));
      const off = Math.min(Math.max(tick(n.end), on + 1), Math.max(last, on + 1));
      events.push([on, 1, [0x90 | n.channel, n.midi, n.velocity]], [off, 0, [0x80 | n.channel, n.midi, 0]]);
    }
    events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const body = [0, 0xff, 0x03, ...varLen(text(t.name).length), ...text(t.name)];
    let at = 0;
    for (const [when, , bytes] of events) { body.push(...varLen(when - at), ...bytes); at = when; }
    body.push(...varLen(Math.max(0, last - at)), 0xff, 0x2f, 0);
    for (const b of chunk('MTrk', body)) out.push(b);
  }
  return Uint8Array.from(out);
}

// ---- credits.txt ----------------------------------------------------------------------------------------------------

/** The Terms page's own sentence on who owns a download (landing/legal/terms.en.tsx; a test keeps the two the same). */
export const PACK_RIGHTS = 'You own what you make: your code, the sounds you upload, the audio you download.';
/** Where it may be used, plan by plan: the one rule (rights.ts), without its first sentence (PACK_RIGHTS says that). */
const RIGHTS_USE = RIGHTS_ANSWER.en.replace(/^You own what you make\. /, '');

/** A licence that asks for the maker to be named (CC BY, CC BY-SA, MIT), or that states none. */
const asksCredit = (c: SoundCredit) => /^(CC BY|MIT)/.test(c.licence) || c.licenceUrl === null;

/**
 * The credits a track owes for the built-in sounds it plays (`sounds`: their names, as the check lists them), from
 * the same list the Terms page shows (soundPacks.ts). Sounds whose licence asks for no credit (CC0, Unlicense), synth
 * sounds and a person's own uploads give none.
 */
export function soundCreditsNeeded(sounds: readonly string[], set: SoundPackSet): SoundCredit[] {
  const names = sounds.map((s) => s.split(':')[0].toLowerCase());
  const out: SoundCredit[] = [];
  for (const p of soundPacksFor(set)) {
    const used = p.prefix ? names.some((n) => n.startsWith(p.prefix!)) : p.id === 'piano' ? names.includes('piano') : false;
    if (used && asksCredit(p.credit)) out.push(p.credit);
    // a recording inside a pack with its own credit is named in the credit's title ("Ney notes, ..."): its first word is the sound
    for (const c of p.alsoCredit ?? []) {
      const sound = /^[a-z]+/i.exec(c.title)?.[0].toLowerCase();
      if (sound && names.some((n) => n === sound || n.startsWith(`${sound}_`)) && asksCredit(c)) out.push(c);
    }
  }
  if (names.some((n) => n.startsWith('gm_'))) out.push(GM_SOUNDFONT_CREDIT);
  return out;
}

/** credits.txt: the track, what each file is, how the loop was picked, the credits it owes, and who owns it. */
export function creditsText(o: {
  track: string; termsUrl: string; credits: readonly SoundCredit[]; files: readonly PackFile[];
  loop: LoopPick & { label?: string }; midi: { rounded: number } | null; noMidiWhy?: string;
}): string {
  const name = (k: PackFileKind) => o.files.find((f) => f.kind === k)?.file;
  const bars = `bars ${o.loop.startCycle + 1} to ${o.loop.startCycle + o.loop.cycles}`;
  const lines = [
    `${o.track}: parts pack`,
    'Made with Shawarma.',
    '',
    'Files',
    ...o.files.filter((f) => f.kind === 'part').map((f) => `- ${f.file}: the part "${f.partName}" alone.`),
    `- ${name('mix')}: the whole track.`,
    ...(o.midi ? [`- ${name('midi')}: the notes of each part as a MIDI file, one track per part.${o.midi.rounded ? ` ${o.midi.rounded} notes sit between two keys (quarter tones); MIDI has no such keys, so each is on the nearest one.` : ''} Drum sounds are on the drum channel; other hits with no pitch are on middle C.`] : []),
    `- ${name('loop')}: ${bars} of the track${o.loop.label ? ` (the section "${o.loop.label}")` : ''}, cut on the bar with no tail. It repeats with no gap.`,
    ...(o.midi ? [] : ['', `There is no MIDI file in this pack: ${o.noMidiWhy ?? 'the notes could not be read'}.`]),
    '',
    'Every WAV but the loop file starts at the same moment and has the same length, so they line up in any editor.',
    '',
    'Sound credits',
    ...(o.credits.length
      ? o.credits.map((c) => `- ${c.title}, by ${c.author}. Licence: ${c.licence}${c.licenceUrl ? ` (${c.licenceUrl})` : ''}. Source: ${c.sourceUrl}`)
      : ['No sound in this track asks for a credit.']),
    `The full list of the built-in sounds and their licences: ${o.termsUrl}#sound-credits`,
    '',
    PACK_RIGHTS,
    RIGHTS_USE,
    `Where you may use it: ${o.termsUrl}#use-by-plan`,
    '',
  ];
  return lines.join('\r\n');
}
