// The two small tools of the "Made for" pages: the chord progression maker (/tools/chord-progression) and the loop
// maker (/tools/loop-maker). A visitor picks two things (a key and a mood, or a style and a tempo) and hears the
// result at once, with no sign-up: every pair is a short song written here, checked by the check service
// (templates.test.ts) and recorded like the other clips (learn/audio.ts). "Make a song from this" puts the pair's
// request in the page's song box. Plain data, no browser imports.
import type { Lang } from '@shawarma/shared';
import { layOver, type Words } from '../layOver';
import { drumRows } from '../songParts';
import { toolWordsAr } from './tools.ar';

/** One of the things to pick in a group. */
export interface ToolChoice { id: string; label: string }
export interface ToolGroup { id: string; label: string; choices: ToolChoice[] }

/** A chord of a progression as the tool shows it: its name (Am) and its place in the key (vi). */
export interface ToolChord { name: string; numeral: string }

/** One pair of choices: the song that plays for it and the request it hands to the song box. */
export interface ToolCombo {
  /** The pair's choice ids, in the order of the groups. */
  pick: [string, string];
  /** The clip key (learn/audio.ts). */
  key: string;
  name: string;
  sound: string;
  bpm: number;
  code: string;
  request: string;
  /** The chord tool: the four chords. */
  chords?: ToolChord[];
  /** The loop tool: the drum pattern on 16 steps. */
  steps?: { name: string; steps: boolean[] }[];
}

export interface MadeTool {
  kind: 'chords' | 'loops';
  /** The tool's title over the choices. */
  heading: string;
  groups: [ToolGroup, ToolGroup];
  /** The pair shown first (and typed in the song box before any pick). */
  first: [string, string];
  combos: ToolCombo[];
}

export const comboOf = (tool: MadeTool, a: string, b: string): ToolCombo => {
  const c = tool.combos.find((x) => x.pick[0] === a && x.pick[1] === b);
  if (!c) throw new Error(`no ${tool.kind} pair ${a} ${b}`);
  return c;
};

/* ------------------------------------------------------------------ chords ------------------------------------ */

const SHARPS = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const FLATS = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];
const SHAPES = { maj: [0, 4, 7], min: [0, 3, 7], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10] } as const;
type Shape = keyof typeof SHAPES;
const SUFFIX: Record<Shape, string> = { maj: '', min: 'm', maj7: 'maj7', m7: 'm7' };

interface Mood {
  id: string;
  label: string;
  minor: boolean;
  bpm: number;
  /** Four chords: steps above the key's note, their shape and their numeral. */
  chords: [number, Shape, string][];
  /** What plays the chords, and what else plays (the chords are in `chords`, the roots in `bass`). */
  layers: (chords: string, bass: string) => string[];
  words: string;
}

const MOODS: Mood[] = [
  {
    id: 'happy', label: 'Happy', minor: false, bpm: 100, words: 'happy',
    chords: [[0, 'maj', 'I'], [7, 'maj', 'V'], [9, 'min', 'vi'], [5, 'maj', 'IV']],
    layers: (chords, bass) => [
      `const chords = note("<${chords}>").s("piano").struct("x ~ x x ~ x x ~").gain(.34).room(.3)`,
      `const bass = note("<${bass}>").s("gm_electric_bass_finger").gain(.42)`,
      'const drums = s("bd ~ ~ bd ~ ~ bd ~ ~ ~ ~ bd ~ ~ ~ ~, ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~, hh*8").gain(.28)',
    ],
  },
  {
    id: 'dreamy', label: 'Dreamy', minor: false, bpm: 80, words: 'dreamy',
    chords: [[0, 'maj7', 'Imaj7'], [5, 'maj7', 'IVmaj7'], [4, 'm7', 'iii7'], [9, 'm7', 'vi7']],
    layers: (chords, bass) => [
      `const chords = note("<${chords}>").s("gm_epiano1").gain(.34).room(.5)`,
      `const bass = note("<${bass}>").s("triangle").lpf(600).gain(.4)`,
      'const drums = s("bd ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~ ~ ~ ~ ~, ~ ~ ~ ~ rim ~ ~ ~ ~ ~ ~ ~ rim ~ ~ ~, hh*8").gain(.22)',
    ],
  },
  {
    id: 'sad', label: 'Sad', minor: true, bpm: 72, words: 'sad',
    chords: [[0, 'min', 'i'], [8, 'maj', 'VI'], [3, 'maj', 'III'], [10, 'maj', 'VII']],
    layers: (chords, bass) => [
      `const chords = note("<${chords}>").s("piano").struct("x ~ ~ x ~ ~ x ~").gain(.34).room(.6)`,
      `const strings = note("<${chords}>").s("gm_string_ensemble_1").attack(.5).release(1).gain(.18)`,
      `const bass = note("<${bass}>").s("gm_pad_warm").lpf(500).gain(.3)`,
    ],
  },
  {
    id: 'tense', label: 'Tense', minor: true, bpm: 90, words: 'tense',
    chords: [[0, 'min', 'i'], [8, 'maj', 'VI'], [5, 'min', 'iv'], [7, 'maj', 'V']],
    layers: (chords, bass) => [
      `const chords = note("<${chords}>").s("gm_string_ensemble_1").struct("x*8").decay(.12).sustain(.3).gain(.26)`,
      `const bass = note("<${bass}>").s("sawtooth").lpf(400).gain(.3)`,
      'const drums = s("bd ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~ ~ ~, ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ lt ~ mt ~").gain(.36).room(.4)',
    ],
  },
];

const KEYS: { id: string; label: string; pc: number }[] = [
  { id: 'c', label: 'C', pc: 0 },
  { id: 'e', label: 'E', pc: 4 },
  { id: 'g', label: 'G', pc: 7 },
];

const cap = (n: string) => n[0].toUpperCase() + n.slice(1);

function chordCombo(key: (typeof KEYS)[number], mood: Mood): ToolCombo {
  // a minor key other than E reads with flats (C minor: Ab, Eb, Bb), the rest with sharps
  const names = mood.minor && key.id !== 'e' ? FLATS : SHARPS;
  const at = (midi: number) => `${names[midi % 12]}${Math.floor(midi / 12) - 1}`;
  const chords = mood.chords.map(([step, shape, numeral]) => {
    const root = 48 + ((key.pc + step) % 12);   // the root between C3 and B3
    return {
      name: `${cap(names[(key.pc + step) % 12])}${SUFFIX[shape]}`,
      numeral,
      notes: `[${SHAPES[shape].map((i) => at(root + i)).join(',')}]`,
      bass: at(root - 12),
    };
  });
  const keyName = `${key.label} ${mood.minor ? 'minor' : 'major'}`;
  const list = chords.map((c) => c.name).join(' ');
  const layers = mood.layers(chords.map((c) => c.notes).join(' '), chords.map((c) => c.bass).join(' '));
  const code = `setcpm(${mood.bpm / 4}) // ${mood.bpm} BPM, ${keyName}: ${list}

${layers.join('\n')}

stack(${layers.map((l) => l.match(/^const (\w+)/)![1]).join(', ')})
`;
  return {
    pick: [key.id, mood.id],
    key: `tool-chords-${key.id}-${mood.id}`,
    name: `${keyName}, ${mood.words}`,
    sound: `${list} · ${mood.bpm} BPM`,
    bpm: mood.bpm,
    code,
    request: `A ${mood.words} track on the chords ${list} (${keyName}), with drums, bass and a melody`,
    chords: chords.map(({ name, numeral }) => ({ name, numeral })),
  };
}

export const CHORD_TOOL: MadeTool = {
  kind: 'chords',
  heading: 'Pick a key and a mood',
  groups: [
    { id: 'key', label: 'Key', choices: KEYS.map(({ id, label }) => ({ id, label })) },
    { id: 'mood', label: 'Mood', choices: MOODS.map(({ id, label }) => ({ id, label })) },
  ],
  first: ['c', 'happy'],
  combos: KEYS.flatMap((k) => MOODS.map((m) => chordCombo(k, m))),
};

/* ------------------------------------------------------------------ loops ------------------------------------- */

interface Style {
  id: string;
  label: string;
  /** Slower, normal, faster. */
  bpms: [number, number, number];
  words: string;
  /** The layers, two bars long. */
  layers: string[];
}

const STYLES: Style[] = [
  {
    id: 'lofi', label: 'Lofi', bpms: [72, 80, 88], words: 'lofi hip hop loop with drums, bass and warm keys',
    layers: [
      'const drums = s("bd ~ ~ ~ ~ ~ ~ bd ~ ~ bd ~ ~ ~ ~ ~, ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~, hh*8").lpf(3000).gain(.32)',
      'const keys = note("<[a2,c3,e3,g3] [d3,f3,a3,c4]>").s("gm_epiano1").lpf(2000).gain(.3).room(.4)',
      'const bass = note("<[a1 ~ ~ a1 ~ ~ e2 ~] [d2 ~ ~ d2 ~ ~ a1 ~]>").s("triangle").lpf(500).gain(.42)',
    ],
  },
  {
    id: 'house', label: 'House', bpms: [118, 124, 128], words: 'house loop with a four-on-the-floor kick, an offbeat bass and piano chords',
    layers: [
      'const drums = s("bd*4, ~ ~ ~ ~ cp ~ ~ ~ ~ ~ ~ ~ cp ~ ~ ~, ~ ~ oh ~ ~ ~ oh ~ ~ ~ oh ~ ~ ~ oh ~, hh*16").gain(.32)',
      'const bass = note("<[~ f2 ~ f2 ~ f2 ~ f2] [~ ab2 ~ ab2 ~ eb2 ~ eb2]>").s("gm_synth_bass_1").gain(.38)',
      'const keys = note("<[f3,ab3,c4,eb4] [ab3,c4,eb4,g4]>").s("piano").struct("~ x ~ ~ x ~ x ~").gain(.28)',
    ],
  },
  {
    id: 'trap', label: 'Trap', bpms: [130, 140, 150], words: 'trap beat with a deep 808, fast hi-hats and dark bells',
    layers: [
      'const drums = s("bd ~ ~ ~ ~ ~ ~ bd ~ ~ bd ~ ~ ~ ~ ~, ~ ~ ~ ~ ~ ~ ~ ~ cp ~ ~ ~ ~ ~ ~ ~, hh*16").gain(.32)',
      'const bass = note("<[c2 ~ ~ ~ ~ ~ ~ c2 ~ ~ eb2 ~ ~ ~ ~ ~] [ab1 ~ ~ ~ ~ ~ ~ ab1 ~ ~ g1 ~ ~ ~ ~ ~]>").s("sine").decay(.6).sustain(.4).gain(.5)',
      'const bells = note("<[c5 ~ eb5 ~ g5 ~ eb5 ~] [ab4 ~ c5 ~ eb5 ~ d5 ~]>").s("glockenspiel").gain(.16).room(.4)',
    ],
  },
  {
    id: 'dnb', label: 'Drum and bass', bpms: [160, 170, 176], words: 'drum and bass loop with fast broken drums, a rolling bass and a pad',
    layers: [
      'const drums = s("bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~, ~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~, hh*8").gain(.36)',
      'const bass = note("<[d2 ~ ~ d2 ~ ~ f2 ~] [bb1 ~ ~ bb1 ~ ~ c2 ~]>").s("sawtooth").lpf(500).gain(.3)',
      'const pad = note("<[d3,f3,a3] [bb2,d3,f3]>").s("gm_pad_warm").attack(.4).gain(.2)',
    ],
  },
];

const TEMPOS: ToolChoice[] = [{ id: 'slow', label: 'Slower' }, { id: 'normal', label: 'Normal' }, { id: 'fast', label: 'Faster' }];

function loopCombo(style: Style, tempo: number): ToolCombo {
  const bpm = style.bpms[tempo];
  const code = `setcpm(${bpm / 4}) // ${bpm} BPM, a ${style.label.toLowerCase()} loop

${style.layers.join('\n')}

stack(${style.layers.map((l) => l.match(/^const (\w+)/)![1]).join(', ')})
`;
  const names = style.layers.map((l) => l.match(/^const (\w+)/)![1]);
  return {
    pick: [style.id, TEMPOS[tempo].id],
    key: `tool-loop-${style.id}-${TEMPOS[tempo].id}`,
    name: `${style.label} loop`,
    sound: `${bpm} BPM · ${names.join(', ')}`,
    bpm,
    code,
    request: `A ${style.words}, at ${bpm} BPM`,
    steps: drumRows(code).map(({ name, steps }) => ({ name, steps })),
  };
}

export const LOOP_TOOL: MadeTool = {
  kind: 'loops',
  heading: 'Pick a style and a tempo',
  groups: [
    { id: 'style', label: 'Style', choices: STYLES.map(({ id, label }) => ({ id, label })) },
    { id: 'tempo', label: 'Tempo', choices: TEMPOS },
  ],
  first: ['trap', 'normal'],
  combos: STYLES.flatMap((s) => [0, 1, 2].map((t) => loopCombo(s, t))),
};

export const MADE_TOOLS: readonly MadeTool[] = [CHORD_TOOL, LOOP_TOOL];

/** A tool in a language: the English tool with that language's words laid over it (made/tools.ar.ts). The ids, chord
 *  names, BPM, code and clip keys stay the same. */
const WORDS: Partial<Record<Lang, (tool: MadeTool) => Words<MadeTool>>> = { ar: toolWordsAr };
export const toolFor = (tool: MadeTool, lang: Lang): MadeTool => {
  const words = WORDS[lang];
  return words ? layOver(tool, words(tool)) : tool;
};
/** Every tool pair's song, for the check service's tests and the recordings. */
export const TOOL_SONGS: readonly ToolCombo[] = MADE_TOOLS.flatMap((t) => t.combos);
