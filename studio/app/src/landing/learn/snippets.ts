// Every piece of Strudel code shown on the /learn pages and the home page, as plain data. The check
// service runs each one through its inspector with the hosted sound packs (check-service/src/learn.test.ts),
// so a snippet that names a function Strudel does not have, or a sound hosted Shawarma does not offer,
// fails a test instead of reaching a reader. Each one also has a recording for its Listen button (audio.ts):
// after changing one, run `pnpm -C studio/app learn-audio`. Keep this file free of browser imports.

/** Code blocks of the guides, keyed by where they appear. */
export const SNIPPETS = {
  // ---- the home page ----
  homeDrums: `const drums = s("bd*4, [~ cp]*2, [~ hh]*4").gain(.85)
const bass = note("<c2 a1 f1 g1>*4").s("sawtooth").lpf(700)

stack(drums, bass)`,

  // ---- /learn/tutorial ----
  first: `s("bd sd")`,
  firstFour: `s("bd hh sd hh")`,
  rests: `s("bd ~ sd ~")`,
  repeat: `s("bd*2 sd bd sd")`,
  brackets: `s("bd [sd sd] hh [hh oh]")`,
  alternate: `s("bd <sd cp> bd <sd [cp cp]>")`,
  layers: `s("bd*4, [~ hh]*4, ~ sd ~ sd")`,
  stack: `stack(
  s("bd*4"),
  s("[~ hh]*4"),
  s("~ sd ~ sd"),
)`,
  notes: `note("c3 e3 g3 b3").s("piano")`,
  midi: `note("48 52 55 59").s("piano")`,
  chords: `note("<[c3,e3,g3] [a2,c3,e3] [f2,a2,c3] [g2,b2,d3]>").s("piano")`,
  scale: `n("0 2 4 <6 7>").scale("C4:minor").s("piano")`,
  synths: `note("c2 c3 eb2 g2").s("<sawtooth square triangle sine>")`,
  instruments: `note("d4 f4 a4 c5").s("gm_acoustic_guitar_nylon")`,
  sampleIndex: `s("hh hh:1 hh:2 hh:1")`,
  tempo: `setcpm(124/4) // 124 BPM, four beats to a cycle

s("bd*4, [~ hh]*4")`,
  effects: `note("c2 c2 eb2 g1").s("sawtooth")
  .lpf(600)
  .gain(.6)
  .room(.4)`,
  patternEffect: `s("hh*8").gain("[.9 .4 .6 .4]*2")`,
  signal: `note("c2*8").s("sawtooth").lpf(sine.range(300, 2000).slow(8))`,
  lastOf: `s("bd ~ sd ~").lastOf(4, x => x.fast(2))`,
  together: `setcpm(30) // 120 BPM

const drums = s("bd*4, [~ cp]*2, [~ hh]*4").gain(.8)
const bass = note("<[c2*4] [a1*4] [f1*4] [g1*4]>").s("sawtooth").lpf(600).gain(.5)
const keys = note("<[c4,e4,g4] [c4,e4,a4] [c4,f4,a4] [b3,d4,g4]>")
  .s("piano").struct("~ x ~ x").gain(.5)

stack(drums, bass, keys)`,

  // ---- the live editor's first beat, in the column beside the guides (liveCode.ts STARTER) ----
  starter: `setcpm(30) // 120 BPM

stack(
  s("bd*4, [~ cp]*2, [~ hh]*4"),
  note("<c2 ab1 f1 g1>").struct("x*8")
    .s("sawtooth").lpf(600).gain(.5),
  n("0 2 4 <6 7>").scale("C4:minor")
    .s("piano").gain(.6),
)`,

  // ---- /learn/drum-patterns ----
  grid16: `s("bd ~ ~ ~ sd ~ ~ ~ bd ~ bd ~ sd ~ ~ ~")`,
  fourFloor: `s("bd*4")`,
  backbeat: `s("bd*4, ~ cp ~ cp")`,
  hats8: `s("bd*4, hh*8")`,
  hatsOff: `s("bd*4, [~ hh]*4")`,
  hats16: `s("bd*4, hh*16").gain("[.9 .5 .7 .5]*4")`,
  house: `setcpm(31) // 124 BPM

s("bd*4, [~ cp]*2, [~ hh]*4, ~ ~ ~ oh")`,
  rock: `setcpm(28) // 112 BPM

s("bd ~ ~ ~ sd ~ ~ ~ bd ~ bd ~ sd ~ ~ ~, hh*8")`,
  boomBap: `setcpm(90/4) // 90 BPM

stack(
  s("bd ~ ~ bd ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~"),
  s("~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~"),
  s("hh*8").gain("[.8 .5]*4").swing(4),
)`,
  breakbeat: `setcpm(34) // 136 BPM

s("bd ~ ~ bd ~ ~ bd ~, ~ ~ sd ~ ~ sd ~ [~ sd], hh*8")`,
  euclid: `s("bd(3,8), hh(5,8), rim(2,8,3)")`,
  euclidFn: `s("cb").euclid(5, 16)`,
  degrade: `s("bd*4, hh*16?")`,
  degradeBy: `s("bd*4, hh*16").degradeBy(.3)`,
  fill: `s("<[bd ~ sd ~]!3 [bd sd [sd sd] [sd sd sd sd]]>, hh*8")`,
  fillFn: `s("bd ~ sd ~, hh*8").lastOf(4, x => x.ply(2))`,
  crash: `s("bd*4, [~ cp]*2, [~ hh]*4, <cr ~ ~ ~>")`,
  toms: `s("<~ ~ ~ [lt mt ht ht]>, bd*4")`,
  maqsum: `setcpm(27.5) // 110 BPM, maqsum: dum tek - tek dum - tek -

stack(
  s("darbuka:0").struct("x ~ ~ ~ ~ ~ ~ ~ x ~ ~ ~ ~ ~ ~ ~"),
  s("darbuka:4").struct("~ ~ x ~ ~ ~ x ~ ~ ~ ~ ~ x ~ ~ ~").gain(.6),
)`,

  // ---- the five lessons on /learn: one track, then the same track with one thing changed ----
  courseBase: `setcpm(25) // 100 BPM

const drums = s("bd ~ sd ~, [~ hh]*2").gain(.5)
const bass = note("<c2 a1 f1 g1>").s("sawtooth").lpf(600).gain(.4)
const keys = note("<[c3,e3,g3] [a2,c3,e3] [f2,a2,c3] [g2,b2,d3]>").s("piano").gain(.4)

stack(drums, bass, keys)`,
  courseTempo: `setcpm(32) // 128 BPM: the only change

const drums = s("bd ~ sd ~, [~ hh]*2").gain(.5)
const bass = note("<c2 a1 f1 g1>").s("sawtooth").lpf(600).gain(.4)
const keys = note("<[c3,e3,g3] [a2,c3,e3] [f2,a2,c3] [g2,b2,d3]>").s("piano").gain(.4)

stack(drums, bass, keys)`,
  courseDrums: `setcpm(25) // 100 BPM
// the hi-hats: eight a bar instead of two

const drums = s("bd ~ sd ~, hh*8").gain(.5)
const bass = note("<c2 a1 f1 g1>").s("sawtooth").lpf(600).gain(.4)
const keys = note("<[c3,e3,g3] [a2,c3,e3] [f2,a2,c3] [g2,b2,d3]>").s("piano").gain(.4)

stack(drums, bass, keys)`,
  courseNotes: `setcpm(25) // 100 BPM
// the bass: each note jumps up an octave and back

const drums = s("bd ~ sd ~, [~ hh]*2").gain(.5)
const bass = note("<[c2 c3]*2 [a1 a2]*2 [f1 f2]*2 [g1 g2]*2>").s("sawtooth").lpf(600).gain(.4)
const keys = note("<[c3,e3,g3] [a2,c3,e3] [f2,a2,c3] [g2,b2,d3]>").s("piano").gain(.4)

stack(drums, bass, keys)`,
  courseSound: `setcpm(25) // 100 BPM
// the chords: on a marimba instead of a piano

const drums = s("bd ~ sd ~, [~ hh]*2").gain(.5)
const bass = note("<c2 a1 f1 g1>").s("sawtooth").lpf(600).gain(.4)
const keys = note("<[c3,e3,g3] [a2,c3,e3] [f2,a2,c3] [g2,b2,d3]>").s("marimba").gain(.4)

stack(drums, bass, keys)`,
  courseFilter: `setcpm(25) // 100 BPM
// the bass filter: 600 became 2500, so it sounds brighter

const drums = s("bd ~ sd ~, [~ hh]*2").gain(.5)
const bass = note("<c2 a1 f1 g1>").s("sawtooth").lpf(2500).gain(.4)
const keys = note("<[c3,e3,g3] [a2,c3,e3] [f2,a2,c3] [g2,b2,d3]>").s("piano").gain(.4)

stack(drums, bass, keys)`,
} as const;

export type SnippetId = keyof typeof SNIPPETS;

/** One row of the cheat sheet: what you write, and what it does. `run` is a full, runnable example. */
export interface CheatRow { code: string; does: string; run: string }
export interface CheatGroup { id: string; title: string; intro?: string; rows: CheatRow[] }

const row = (code: string, does: string, run = code): CheatRow => ({ code, does, run });

export const CHEAT_SHEET: CheatGroup[] = [
  {
    id: 'mini-notation',
    title: 'Mini-notation',
    intro: 'The text inside the quotes. Everything in one pair of quotes plays in one cycle.',
    rows: [
      row('s("bd sd hh sd")', 'Steps separated by spaces share the cycle equally.'),
      row('s("bd ~ sd -")', 'A rest. ~ and - both mean silence for that step.'),
      row('s("bd [sd sd] hh")', 'Square brackets fit several steps into one.'),
      row('s("bd <sd cp>")', 'Angle brackets play one item per cycle, in turn.'),
      row('s("bd*4, hh*8")', 'A comma plays patterns at the same time.'),
      row('s("hh*8")', 'Repeat a step, faster: eight hats in the space of one.'),
      row('s("[bd sd hh cp]/2")', 'Slow a group down: it takes two cycles, bd sd and then hh cp.'),
      row('s("bd!3 sd")', 'Repeat a step without squeezing it: same as bd bd bd sd.'),
      row('s("bd@3 sd")', 'Make a step longer: bd takes three quarters of the cycle.'),
      row('s("hh*16?")', 'Drop each step at random, half the time.'),
      row('s("bd(3,8)")', 'Euclidean rhythm: 3 hits spread over 8 steps.'),
      row('s("bd(3,8,2)")', 'The same, rotated by 2 steps.'),
      row('s("hh:2")', 'Pick another recording of a sound, counting from 0.'),
      row('n("0 .. 7").scale("C4:major").s("piano")', 'A range of numbers: 0 1 2 3 4 5 6 7.'),
      row('s("{bd sd hh}%4")', 'Polymeter: loop 3 steps over a grid of 4 per cycle.'),
      row('s("bd [sd|cp|rim]")', 'Pick one of the options at random each cycle.'),
    ],
  },
  {
    id: 'sound',
    title: 'Sounds and notes',
    rows: [
      row('s("bd sd")', 'Play sounds by name. sound() is the same function.'),
      row('note("c3 e3 g3")', 'Play notes by name and octave (c3 is the C below middle C).'),
      row('note("48 52 55")', 'Notes as MIDI numbers: 60 is middle C.'),
      row('note("[c3,e3,g3]")', 'A chord: notes separated by commas inside brackets.'),
      row('n("0 2 4").scale("D4:dorian")', 'Steps of a scale, counted from 0.', 'n("0 2 4").scale("D4:dorian").s("piano")'),
      row('.s("piano")', 'Choose the instrument that plays the notes.', 'note("c3 e3").s("piano")'),
      row('.s("sawtooth")', 'Built-in synths: sawtooth, square, triangle, sine, supersaw.', 'note("c2").s("sawtooth")'),
      row('.n("<0 1 2>")', 'Pick a recording of a sample by number.', 's("hh*4").n("<0 1 2>")'),
    ],
  },
  {
    id: 'combine',
    title: 'Combining patterns',
    rows: [
      row('stack(a, b)', 'Play patterns at the same time.', 'stack(s("bd*4"), s("[~ hh]*4"))'),
      row('cat(a, b)', 'One pattern per cycle, in turn.', 'cat(s("bd*4"), s("bd*2 sd"))'),
      row('seq(a, b)', 'Fit the patterns into one cycle, one after another.', 'seq(s("bd"), s("sd sd"))'),
      row('arrange([4, a], [8, b])', 'An arrangement: a for 4 cycles, then b for 8.', 'arrange([4, s("bd*4")], [8, s("bd*4, [~ hh]*4")])'),
      row('.struct("x ~ x x")', 'Play the pattern on the x steps only.', 'note("c3").s("piano").struct("x ~ x x")'),
      row('.euclid(3, 8)', 'Play on a Euclidean rhythm.', 'note("c3").euclid(3, 8)'),
      row('.mask("1 0 1 1")', 'Silence the steps under a 0.', 's("hh*8").mask("1 0 1 1")'),
    ],
  },
  {
    id: 'time',
    title: 'Time',
    rows: [
      row('setcpm(30)', 'Tempo in cycles per minute. With 4 beats to a cycle, cycles = BPM / 4.', 'setcpm(30)\ns("bd*4")'),
      row('setcps(0.5)', 'Tempo in cycles per second. 0.5 is the default (120 BPM in 4/4).', 'setcps(0.5)\ns("bd*4")'),
      row('.fast(2)', 'Play twice as fast.', 's("bd sd").fast(2)'),
      row('.slow(2)', 'Play half as fast.', 'note("c3 e3 g3 b3").slow(2)'),
      row('.rev()', 'Play each cycle backwards.', 'note("c3 e3 g3 b3").rev()'),
      row('.ply(2)', 'Play every step twice.', 's("bd sd").ply(2)'),
      row('.swing(4)', 'Swing: delay every second event in each quarter.', 's("hh*8").swing(4)'),
      row('.off(1/8, x => x.add(note(12)))', 'Add a copy, shifted later and changed.', 'note("c3 e3").off(1/8, x => x.add(note(12)))'),
      row('.iter(4)', 'Each cycle, start one quarter further into the pattern.', 'note("c3 d3 e3 g3").iter(4)'),
      row('.palindrome()', 'Play forwards, then backwards, every other cycle.', 'note("c3 d3 e3 g3").palindrome()'),
    ],
  },
  {
    id: 'variation',
    title: 'Variation',
    rows: [
      row('.lastOf(4, x => x.fast(2))', 'Change the last of every 4 cycles.', 's("bd sd").lastOf(4, x => x.fast(2))'),
      row('.firstOf(4, x => x.rev())', 'Change the first of every 4 cycles. every() is the same.', 'note("c3 e3 g3").firstOf(4, x => x.rev())'),
      row('.sometimes(x => x.speed(2))', 'Change about half the events, at random.', 's("hh*8").sometimes(x => x.speed(2))'),
      row('.often(...) / .rarely(...)', 'The same, for about 75% or 25% of events.', 's("hh*8").often(x => x.gain(.3))'),
      row('.degradeBy(.3)', 'Drop about 30% of events at random.', 's("hh*16").degradeBy(.3)'),
      row('.jux(rev)', 'Play the pattern on the left, a changed copy on the right.', 'note("c3 e3 g3 b3").jux(rev)'),
    ],
  },
  {
    id: 'effects',
    title: 'Sound shaping',
    rows: [
      row('.gain(.8)', 'Volume. 1 is full; keep layers below it.', 's("bd*4").gain(.8)'),
      row('.lpf(800)', 'Low-pass filter: cut highs above 800 Hz. .lpq() adds resonance.', 'note("c2*4").s("sawtooth").lpf(800)'),
      row('.hpf(300)', 'High-pass filter: cut lows below 300 Hz.', 's("hh*8").hpf(300)'),
      row('.room(.5)', 'Reverb amount. .size() sets the room size.', 'note("c4 e4").s("piano").room(.5)'),
      row('.delay(.3)', 'Echo amount. .delaytime() and .delayfeedback() shape it.', 's("cp ~ ~ ~").delay(.3)'),
      row('.pan("0 1")', 'Stereo position, 0 left to 1 right.', 's("hh*4").pan("0 1")'),
      row('.speed(2)', 'Sample playback speed: 2 is an octave up, -1 plays backwards.', 's("bd sd").speed(2)'),
      row('.crush(4)', 'Bit crusher: lower is grittier.', 's("bd sd").crush(4)'),
      row('.shape(.5)', 'Distortion, 0 to 1.', 's("bd*4").shape(.5)'),
      row('.vowel("a")', 'A vowel filter: a e i o u.', 'note("c2*4").s("sawtooth").vowel("<a o>")'),
      row('.attack(.1).release(.5)', 'Envelope: fade in and out. Also .decay() and .sustain().', 'note("c3").s("sawtooth").attack(.1).release(.5)'),
    ],
  },
  {
    id: 'signals',
    title: 'Movement',
    intro: 'Signals change smoothly over a cycle. Use them anywhere a number goes.',
    rows: [
      row('sine', 'A smooth wave from 0 to 1 and back. Also cosine.', 's("hh*8").gain(sine)'),
      row('saw', 'Rises from 0 to 1, then jumps back.', 's("hh*8").pan(saw)'),
      row('tri / square', 'Triangle and square waves.', 's("hh*8").gain(tri)'),
      row('rand / perlin', 'Random values, jumpy or smooth.', 's("hh*8").gain(perlin)'),
      row('.range(300, 2000)', 'Scale a signal to a range.', 'note("c2*8").s("sawtooth").lpf(sine.range(300, 2000))'),
      row('.slow(8)', 'Make the movement take 8 cycles.', 'note("c2*8").s("sawtooth").lpf(sine.range(300, 2000).slow(8))'),
      row('.segment(16)', 'Turn a signal into 16 steps per cycle.', 'n(saw.range(0, 8).segment(16)).scale("C4:minor").s("piano")'),
    ],
  },
];

/** The sound names the cheat sheet lists, all offered by hosted Shawarma. */
export const SOUND_NAMES: { what: string; names: string[] }[] = [
  { what: 'Drums', names: ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'lt', 'mt', 'ht', 'cr', 'rd', 'cb', 'sh'] },
  { what: 'Synths', names: ['sawtooth', 'square', 'triangle', 'sine', 'supersaw', 'white', 'pink', 'brown'] },
  { what: 'Recorded instruments', names: ['piano', 'oud', 'ney', 'darbuka', 'kalimba', 'marimba', 'vibraphone', 'glockenspiel', 'harp', 'conga', 'bongo', 'tambourine', 'framedrum', 'cajon'] },
  { what: 'Hand drums', names: ['darbuka_doum', 'darbuka_tek', 'darbuka_ka', 'darbuka_slap', 'riq_jingle', 'riq_doum', 'riq_tek', 'bongo_high', 'bongo_low', 'bongo_mute', 'conga_high', 'conga_low', 'conga_mute', 'conga_open'] },
  { what: 'Voices', names: ['voice', 'voice_ah', 'voice_eh', 'voice_ee', 'voice_oh', 'voice_oo', 'voice_words'] },
  { what: 'Rain (with .loop(1))', names: ['rain', 'rain_light'] },
  { what: 'General MIDI', names: ['gm_epiano1', 'gm_acoustic_guitar_nylon', 'gm_electric_bass_finger', 'gm_synth_bass_1', 'gm_string_ensemble_1', 'gm_choir_aahs', 'gm_trumpet', 'gm_flute', 'gm_pad_warm', 'gm_lead_2_sawtooth', 'gm_sitar', 'gm_koto'] },
];

/** Every snippet the site shows, for the check-service test. */
export function allLearnCode(): { where: string; code: string }[] {
  return [
    ...Object.entries(SNIPPETS).map(([where, code]) => ({ where, code })),
    ...CHEAT_SHEET.flatMap((g) => g.rows.map((r) => ({ where: `cheat sheet: ${r.code}`, code: r.run }))),
    ...SOUND_NAMES.flatMap((g) => g.names.map((n) => ({ where: `sound name: ${n}`, code: `note("c3 e3").s("${n}")` }))),
  ];
}
