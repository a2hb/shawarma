import type { Lang } from '@shawarma/shared';
import { layOver, type Words } from '../landing/layOver';
import { TEMPLATES_AR } from './content/templates.ar';

/**
 * Starting points offered by the first-run chooser and the New project dialog (both show `name` and
 * `sound`; the /learn/examples page shows `description`). Each one is checked by the check service's inspect in a
 * unit test, against the hosted sound packs too, so they use only sounds every mode has (no drum-machine banks).
 */
export interface SongTemplate {
  id: string;
  name: string;
  /** How it is made, for people learning Strudel (the examples page). */
  description: string;
  /** What it sounds like, in plain words and one short line (the chooser's cards and the New project dialog). */
  sound: string;
  code: string;
}

export const TEMPLATES: SongTemplate[] = [
  {
    id: 'empty-beat',
    name: 'Simple beat',
    description: 'A kick and hats at 120 BPM. A blank page with a pulse.',
    sound: 'Just a kick drum and hi-hats, nothing else.',
    code: `setcpm(30) // 120 BPM

s("bd*4, [~ hh]*4").gain(.8)
`,
  },
  {
    id: 'house',
    name: 'House groove',
    description: 'Four-on-the-floor, off-beat bass and minor seventh stabs, in four sections.',
    sound: 'A steady dance beat with a bouncing bass and piano chords.',
    code: `setcpm(31) // 124 BPM

const drums = s("bd*4, [~ cp]*2, [~ hh]*4, ~ ~ ~ oh").gain(.36)
const bass = note("<[c2 c3]*4 [a1 a2]*4 [f1 f2]*4 [g1 g2]*4>")
  .s("sawtooth").lpf(700).decay(.15).sustain(0).gain(.22)
const stabs = note("<[c4,eb4,g4,bb4] [a3,c4,eb4,g4] [f3,ab3,c4,eb4] [g3,bb3,d4,f4]>")
  .struct("[~ x]*2").s("piano").gain(.2).room(.3)

arrange(
  [4, drums],                        // intro
  [8, stack(drums, bass, stabs)],    // groove
  [4, stack(bass, stabs)],           // breakdown
  [8, stack(drums, bass, stabs)],    // groove again
)
`,
  },
  {
    id: 'ambient',
    name: 'Ambient pad',
    description: 'Slow major-seventh pads with a wandering filter and a few bell notes.',
    sound: 'Slow, soft chords that drift, with a few bell notes.',
    code: `setcpm(15) // 60 BPM

const pad = note("<[c3,g3,e4,b4] [a2,e3,c4,g4] [f2,c3,a3,e4] [g2,d3,b3,d4]>")
  .s("sawtooth").attack(1.5).release(3).lpf(sine.range(500, 1500).slow(16))
  .gain(.18).room(.9).size(8)
const bells = note("<e5 ~ b4 ~ g5 ~ ~ d5>").s("triangle")
  .decay(.8).sustain(0).gain(.25).delay(.4).room(.8)

arrange(
  [8, pad],                 // pads alone
  [8, stack(pad, bells)],   // bells drift in
)
`,
  },
  {
    id: 'maqam',
    name: 'Maqam groove',
    description: 'Maqsum rhythm on darbuka with an oud line in maqam Hijaz on D.',
    sound: 'Darbuka drums in the maqsum rhythm under a melody in Hijaz.',
    code: `setcpm(27.5) // 110 BPM, maqsum (dum tek - tek dum - tek -)

const dum = s("darbuka:0").struct("x ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~ ~ ~ ~ ~").gain(.9)
const tek = s("darbuka:4").struct("~ ~ ~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~, ~ ~ x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~").gain(.6)
const riq = s("white").struct("[~ x]*8").hpf(8000).decay(.04).sustain(0).gain(.08)
// Hijaz on D: D Eb F# G A Bb C
const oudLine = note(\`<
  [d4 ~ eb4 f#4 g4 ~ f#4 eb4]
  [d4 ~ f#4 g4 a4 bb4 a4 g4]
  [a4 ~ bb4 a4 g4 f#4 g4 ~]
  [f#4 eb4 d4 ~ ~ ~ d4 ~]
>\`).s("oud").gain(.45).room(.3)
const drone = note("d2").s("sawtooth").lpf(300).gain(.12)

arrange(
  [4, stack(dum, tek, riq)],                 // percussion
  [8, stack(dum, tek, riq, oudLine, drone)], // the line enters
)
`,
  },
  {
    id: 'breakbeat',
    name: 'Breakbeat',
    description: 'A syncopated break with a rolling bass line.',
    sound: 'Skipping, broken drums over a rolling bass.',
    code: `setcpm(34) // 136 BPM

const breakbeat = s("bd ~ ~ bd ~ ~ bd ~, ~ ~ sd ~ ~ sd ~ [~ sd], hh*8").gain(.6)
const bass = note("<[e1 ~ e2 ~ ~ e1 g1 ~] [a1 ~ a2 ~ ~ a1 b1 ~]>")
  .s("square").lpf(500).decay(.2).sustain(0).gain(.32)

arrange(
  [4, breakbeat],               // drums
  [8, stack(breakbeat, bass)],  // bass joins
)
`,
  },
];

export const BLANK_TEMPLATE = TEMPLATES[0];

/** The templates' words (name, description, sound) in a language, by id: an Arabic content file adds `ar` here
 *  (e.g. projects/content/templates.ar.ts). The code and ids stay; missing words stay English. */
const TEMPLATE_WORDS: Partial<Record<Lang, Readonly<Record<string, Words<Pick<SongTemplate, 'name' | 'description' | 'sound'>>>>>> = { ar: TEMPLATES_AR };
export const templatesFor = (lang: Lang): SongTemplate[] => {
  const words = TEMPLATE_WORDS[lang];
  return words ? TEMPLATES.map((t) => layOver(t, words[t.id] as Words<SongTemplate> | undefined)) : TEMPLATES;
};
