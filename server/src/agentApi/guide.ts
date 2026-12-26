// What an outside agent reads about writing Shawarma music code (the guide tool, GET /v1/guide) and the
// sounds it can use (list_sounds). Taken from the /learn cheat sheet and the assistant's own notes. The
// privacy rule: this text says "Shawarma music code" and never names the engine underneath (a test checks).
import { RIGHTS_AGENT, VOICE_WORDS } from '@shawarma/shared';

type Row = [code: string, does: string];
interface Group { title: string; intro?: string; rows: Row[] }

const SHEET: Group[] = [
  {
    title: 'Mini-notation',
    intro: 'The text inside the double quotes. Everything in one pair of quotes plays in one cycle.',
    rows: [
      ['s("bd sd hh sd")', 'Steps separated by spaces share the cycle equally.'],
      ['s("bd ~ sd -")', 'A rest: ~ and - both mean silence for that step.'],
      ['s("bd [sd sd] hh")', 'Square brackets fit several steps into one.'],
      ['s("bd <sd cp>")', 'Angle brackets play one item per cycle, in turn.'],
      ['s("bd*4, hh*8")', 'A comma plays patterns at the same time.'],
      ['s("hh*8")', 'Repeat a step, faster: eight hats in the space of one.'],
      ['s("[bd sd hh cp]/2")', 'Slow a group down: it takes two cycles.'],
      ['s("bd!3 sd")', 'Repeat a step without squeezing it: bd bd bd sd.'],
      ['s("bd@3 sd")', 'Make a step longer: bd takes three quarters of the cycle.'],
      ['s("hh*16?")', 'Drop each step at random, half the time.'],
      ['s("bd(3,8)")', 'Euclidean rhythm: 3 hits spread over 8 steps; s("bd(3,8,2)") rotates it.'],
      ['s("hh:2")', 'Another recording of a sound, counting from 0.'],
      ['n("0 .. 7")', 'A range of numbers: 0 1 2 3 4 5 6 7.'],
      ['s("bd [sd|cp|rim]")', 'Pick one of the options at random each cycle.'],
    ],
  },
  {
    title: 'Sounds and notes',
    rows: [
      ['s("bd sd")', 'Play sounds by name. sound() is the same function.'],
      ['note("c3 e3 g3")', 'Notes by name and octave (c3 is the C below middle C); note("48 52 55") as MIDI numbers.'],
      ['note("[c3,e3,g3]")', 'A chord: notes separated by commas inside brackets.'],
      ['n("0 2 4").scale("D4:dorian")', 'Steps of a scale, counted from 0.'],
      ['.s("piano")', 'The instrument that plays the notes.'],
      ['.s("sawtooth")', 'Built-in synths: sawtooth, square, triangle, sine, supersaw.'],
      ['.bank("808")', 'A drum machine for s("bd sd hh oh cp rim lt mt ht cr"): "808" (also cb) or "909" (also rd).'],
    ],
  },
  {
    title: 'Combining patterns',
    rows: [
      ['stack(a, b)', 'Play patterns at the same time.'],
      ['cat(a, b)', 'One pattern per cycle, in turn.'],
      ['seq(a, b)', 'Fit the patterns into one cycle, one after another.'],
      ['arrange([4, a], [8, b])', 'The track form: a for 4 cycles, then b for 8. The track is as long as all of them together.'],
      ['.struct("x ~ x x")', 'Play the pattern on the x steps only.'],
      ['.mask("1 0 1 1")', 'Silence the steps under a 0.'],
    ],
  },
  {
    title: 'Time',
    rows: [
      ['setcpm(30)', 'Tempo in cycles per minute. With 4 beats to a cycle, BPM = cpm x 4 (30 is 120 BPM).'],
      ['.fast(2) / .slow(2)', 'Twice as fast, half as fast.'],
      ['.rev()', 'Play each cycle backwards.'],
      ['.ply(2)', 'Play every step twice.'],
      ['.swing(4)', 'Swing: delay every second event in each quarter.'],
      ['.off(1/8, x => x.add(note(12)))', 'Add a copy, shifted later and changed.'],
    ],
  },
  {
    title: 'Variation',
    rows: [
      ['.lastOf(4, x => x.fast(2))', 'Change the last of every 4 cycles (.firstOf for the first).'],
      ['.sometimes(x => x.speed(2))', 'Change about half the events at random (.often 75%, .rarely 25%).'],
      ['.degradeBy(.3)', 'Drop about 30% of the events at random.'],
      ['.jux(rev)', 'The pattern on the left, a changed copy on the right.'],
    ],
  },
  {
    title: 'Sound shaping',
    rows: [
      ['.gain(.8)', 'Volume. 1 is full; keep layers below it.'],
      ['.lpf(800) / .hpf(300)', 'Low-pass and high-pass filters, in Hz. .lpq() adds resonance.'],
      ['.room(.5)', 'Reverb amount; .size() sets the room size.'],
      ['.delay(.3)', 'Echo amount; .delaytime() and .delayfeedback() shape it.'],
      ['.pan("0 1")', 'Stereo position, 0 left to 1 right.'],
      ['.speed(2)', 'Sample speed: 2 is an octave up, -1 plays backwards.'],
      ['.crush(4) / .shape(.5)', 'Bit crusher (lower is grittier) and distortion (0 to 1).'],
      ['.attack(.1).release(.5)', 'Envelope: fade in and out. Also .decay() and .sustain().'],
      ['.glide(.1)', 'Each note slides from the note before it, over .1 seconds (portamento). Put it on one melody or bass line.'],
      ['.velocity(.5)', 'A master level on the whole track, so loud sections do not clip.'],
    ],
  },
  {
    title: 'Movement',
    intro: 'Signals change smoothly over a cycle. Use them anywhere a number goes.',
    rows: [
      ['sine / saw / tri / square', 'Waves from 0 to 1.'],
      ['rand / perlin', 'Random values, jumpy or smooth.'],
      ['.range(300, 2000).slow(8)', 'Scale a signal to a range, and stretch it over 8 cycles: .lpf(sine.range(300, 2000).slow(8)).'],
      ['.segment(16)', 'Turn a signal into 16 steps per cycle.'],
    ],
  },
];

/** The sounds the guide and list_sounds name (all offered by hosted Shawarma). */
export const SOUND_GROUPS: { name: string; names: string[] }[] = [
  { name: 'Drums', names: ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'lt', 'mt', 'ht', 'cr', 'rd', 'cb', 'sh'] },
  { name: 'Drum machines (with .bank)', names: ['808', '909'] },
  { name: 'Synths', names: ['sawtooth', 'square', 'triangle', 'sine', 'supersaw', 'white', 'pink', 'brown'] },
  { name: 'Arabic percussion', names: ['darbuka_doum', 'darbuka_tek', 'darbuka_ka', 'darbuka_slap', 'riq_jingle', 'riq_doum', 'riq_tek'] },
  { name: 'Hand drums', names: ['bongo_high', 'bongo_low', 'bongo_mute', 'conga_high', 'conga_open', 'conga_low', 'conga_mute'] },
  { name: `Voices (sung vowels and syllables; voice_words sings fixed phrases, .n() picks one: ${VOICE_WORDS.map((w, n) => `${n} "${w.words}"`).join(', ')}; no other words)`, names: ['voice', 'voice_ah', 'voice_eh', 'voice_ee', 'voice_oh', 'voice_oo', 'voice_words', 'gm_choir_aahs'] },
  { name: 'Rain (recorded loops: add .loop(1) and give it one long note, e.g. s("rain").loop(1).slow(8).gain(.4))', names: ['rain', 'rain_light'] },
  { name: 'Recorded instruments', names: ['piano', 'oud', 'ney', 'darbuka', 'kalimba', 'marimba', 'vibraphone', 'glockenspiel', 'harp', 'conga', 'bongo', 'tambourine', 'framedrum', 'cajon'] },
  { name: 'General MIDI', names: ['gm_epiano1', 'gm_acoustic_guitar_nylon', 'gm_electric_bass_finger', 'gm_synth_bass_1', 'gm_string_ensemble_1', 'gm_choir_aahs', 'gm_trumpet', 'gm_flute', 'gm_pad_warm', 'gm_lead_2_sawtooth', 'gm_sitar', 'gm_koto', 'gm_shakuhachi'] },
];

/** Maqam scales on D, as notes (quarter tones are rounded to the nearest semitone). */
export const SCALES: { name: string; notes: string; feel: string }[] = [
  { name: 'Hijaz', notes: 'd eb f# g a bb c', feel: 'the classic "Middle Eastern" sound: a wide step from the second to the third' },
  { name: 'Nahawand', notes: 'd e f g a bb c#', feel: 'like harmonic minor: dark and singing' },
  { name: 'Kurd', notes: 'd eb f g a bb c', feel: 'like phrygian: dark, with a low second' },
  { name: 'Bayati (rounded)', notes: 'd eb f g a bb c', feel: 'its second is a quarter tone higher in real playing; here it is rounded down' },
  { name: 'Rast (rounded)', notes: 'd e f# g a b c', feel: 'bright; its third and seventh sit a quarter tone lower in real playing' },
  { name: 'Saba (rounded)', notes: 'd eb f gb a bb c', feel: 'sad and tense: the fourth is low' },
  { name: 'Ajam', notes: 'd e f# g a b c#', feel: 'like major' },
];

export const GUIDE_SHAPE = `setcpm(30)   // 120 BPM: 30 cycles a minute, 4 beats to a cycle

const drums = stack(
  s("bd*4"),
  s("[~ hh]*4").gain(.6),
  s("~ cp").room(.2),
)
const bass = note("<c2 eb2 g1 bb1>").s("sawtooth").lpf(600).gain(.5)
const lead = n("<0 2 4 7>*2").scale("C4:minor").s("triangle").gain(.35).delay(.2)

arrange(
  [4, drums],                    // intro: 4 cycles = 8 seconds at this tempo
  [8, stack(drums, bass)],       // groove
  [8, stack(drums, bass, lead)], // the full thing
).velocity(.8)`;

const RULES = [
  'Every "double-quoted" string becomes a pattern. Pass plain words with \'single quotes\'.',
  'A line that starts with "(" joins the line before it. Assign to a const first, or start the line with ";".',
  'Never name your own helpers after built-in functions (note, s, sound, gain, stack, arrange, piano, silence).',
  'Layers add up and loud sections clip: keep each layer\'s gain below 1 and put .velocity(0.5 to 0.8) on the whole track.',
  'Keep section lengths in whole cycles, so changes land on the downbeat.',
  'Use only sound names that check_code knows (list_sounds); it reports unknown ones.',
];

export const GUIDE_MAQSUM = `setcpm(27.5) // 110 BPM, the maqsum rhythm: dum tek - tek dum - tek -
const perc = s("darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~").gain(.8)
const line = note("<[d3 eb3 f#3 g3] [a3*8]>").s("oud").clip(1).gain(.5).room(.2)   // Hijaz on D; a long note is tremolo, clip(1) stops each note
arrange([4, perc], [8, stack(perc, line)])`;

export const GUIDE_SET = `setcpm(27.5) // 110 BPM; every scene shares this speed and key
const pad = note("<[a3,c4,e4] [f3,a3,c4]>").s("triangle").attack(.1).release(.5).gain(.4)
const bass = note("<a1 f1>*4").s("sawtooth").lpf(500).gain(.45)
const drums = s("bd*4, [~ sd]*2, hh*8").bank("808").gain(.6)
const lead = note("<[a4 c5 e5 c5] [f4 a4 c5 a4]>*2").s("square").lpf(2200).gain(.2)
const won = note("a4 c5 e5 a5").s("square").lpf(3000).gain(.3)
const lost = note("e4 d4 c4 a3").s("triangle").gain(.4)
arrange(
  [4, pad],                            // scene: Menu - calm
  [8, stack(pad, bass, drums)],        // scene: Level - moving
  [8, stack(drums.fast(2), bass, lead)], // scene: Boss - heavy
  [1, won],                            // scene: Win - bright
  [1, lost],                           // scene: Lose - low
)`;

export const GUIDE_TITLE = 'Shawarma music code: a short guide for agents';

/** The whole guide, as Markdown. */
export const GUIDE = [
  `# ${GUIDE_TITLE}`,
  'A Shawarma track is music code: patterns of sounds and notes that loop in cycles, layered with stack() and put in order with arrange(). The track is the code, so a change can touch one part (only the drums) and leave the rest as it is.',
  '## Two ways to make a track',
  '- **Shawarma composes** (make_song, change_song): send words, and Shawarma writes or changes the code. Counts toward the person\'s monthly chat use (Pro).',
  '- **You compose** (write_song): write the code yourself with this guide and list_sounds, test it with check_code, then save it with write_song. No AI cost; works on the Free plan. write_song refuses code that does not play.',
  '## The shape of a track',
  '```\n' + GUIDE_SHAPE + '\n```',
  'Length: the cycles in arrange() added up, times 60, divided by the cpm. Above: 20 cycles at 30 cpm = 40 seconds.',
  '## Rules that save a failed check',
  RULES.map((r, i) => `${i + 1}. ${r}`).join('\n'),
  ...SHEET.flatMap((g) => [`## ${g.title}`, ...(g.intro ? [g.intro] : []), g.rows.map(([code, does]) => `- \`${code}\`: ${does}`).join('\n')]),
  '## Sounds',
  SOUND_GROUPS.map((g) => `- ${g.name}: ${g.names.join(', ')}`).join('\n'),
  'Many sounds have several recordings: s("hh:2") or .n("<0 1 2>") picks one. list_sounds has the full list, with a search.',
  '## Maqam scales (notes on D)',
  SCALES.map((s) => `- ${s.name}: ${s.notes} (${s.feel})`).join('\n'),
  'Write a maqam line with note(), for example note("d3 eb3 f#3 g3"), and move it with .add(note(n)) or by changing the octave.',
  '```\n' + GUIDE_MAQSUM + '\n```',
  '## Where a track may be used',
  RIGHTS_AGENT,
  '## Music for a game',
  'One track holds the whole set: end it with one arrange() where each section has a comment "// scene: Name - a few words". Each scene repeats until the game changes it; Win and Lose play once. Save it with make_set (code), which gives the files. For one track with three levels of intensity, write separate consts for a pad, a bass, drums and a lead, and use get_parts. In Godot or Unity, unpack the zip in the project and use its script (godot/shawarma_music.gd or unity/ShawarmaMusic.cs): it reads track.json, so write no loader of your own.',
  '```\n' + GUIDE_SET + '\n```',
].join('\n\n');
