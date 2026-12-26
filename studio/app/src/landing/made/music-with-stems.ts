import { SWAP_SONGS } from './songs/swap';
import type { MadeFor } from './types';

// One song, its four layers named: all of them, two of them, and one changed.
const layers = (bass: string) => `const drums = s("bd ~ ~ bd ~ ~ sd ~, [~ hh]*4, ~ ~ ~ ~ ~ ~ ~ oh").gain(.38)
${bass}
const chords = note("<[e3,g3,b3,d4] [a2,c3,e3,g3] [d3,f#3,a3,c4] [g2,b2,d3,f#3]>")
  .s("gm_epiano1").struct("~ x ~ x").gain(.3)
const melody = note("<[b4 ~ d5 e5] [~ e5 d5 b4] [a4 ~ c5 d5] [~ ~ b4 ~]>").s("vibraphone").gain(.24).delay(.2)`;
const BASS = 'const bass = note("<[e2 ~ e2 g2] [a1 ~ a1 c2] [d2 ~ d2 f#2] [g1 ~ g1 b1]>").s("gm_electric_bass_finger").gain(.45)';
const SLAP = '// the bass, changed: busier, and a synth\nconst bass = note("<[e2 e3 ~ e2 g2 ~ e2 b1] [a1 a2 ~ a1 c2 ~ a1 e2] [d2 d3 ~ d2 f#2 ~ d2 a1] [g1 g2 ~ g1 b1 ~ g1 d2]>").s("gm_synth_bass_1").gain(.4)';
const song = (bass: string, parts: string) => `setcpm(26) // 104 BPM, E minor, four layers

${layers(bass)}

${parts}
`;

export const MUSIC_WITH_STEMS: MadeFor = {
  id: 'music-with-stems',
  path: '/make/music-with-stems',
  name: 'Music with stems',
  blurb: 'Drums, bass, chords and melody as stems you edit.',
  title: 'AI music maker with stems: edit every part',
  description:
    'Make instrumentals with drums, bass, chords and melody as stems. Change one, or swap its instrument, by asking. The rest plays on as it was.',
  h1: 'Music with stems you can edit',
  h1Tail: 'you can edit',
  theme: 'mixer',
  intro: [
    'In Shawarma every track is made of separate parts: drums, bass, chords, melody. Each one has a name, like a stem.',
    'Ask for a change to one part, and only that part changes. Turn parts off, add new ones, and download the versions you need.',
  ],
  songsHeading: 'Then, one part at a time',
  songs: [
    { own: { id: 'made-stems-all', emoji: '🎛️', name: 'All four parts', sound: 'drums, bass, chords and melody', code: song(BASS, 'stack(drums, bass, chords, melody)'), clipFrom: 0 } },
    { own: { id: 'made-stems-rhythm', emoji: '🥁', name: 'Drums and bass only', sound: 'the same track, two parts', ask: 'only the drums and the bass', code: song(BASS, 'stack(drums, bass)'), clipFrom: 0 } },
    { own: { id: 'made-stems-bass', emoji: '🎸', name: 'A new bass', sound: 'the other parts stay the same', ask: 'make the bass busier, a synth bass', code: song(SLAP, 'stack(drums, bass, chords, melody)'), clipFrom: 0 } },
  ],
  more: [{
    heading: 'Swap one instrument, keep the rest',
    text: 'Each part is a line of code, so a swap changes one line. The same notes come back on the new instrument.',
    songs: SWAP_SONGS,
  }],
  points: {
    heading: 'Why separate parts matter',
    items: [
      { icon: '🎯', title: 'Fix one thing', text: 'The bass is too busy? Change the bass. The drums, chords and melody stay as they were.' },
      { icon: '🗂️', title: 'Versions for every use', text: 'Keep a full mix, a version without the melody and one with drums only. Every version is saved.' },
      { icon: '👀', title: 'See how it is made', text: 'Each part is a few lines of code with its own name. Open it, or leave it to the chat.' },
    ],
  },
  asks: ['only the drums and the bass', 'make the bass busier', 'play the melody on an oud, keep the rest', 'take the melody out of the first eight bars', 'make the chords play on every beat'],
  faq: [
    { q: 'What is a stem?', a: 'One part of a track on its own, like the drums or the bass. Here every track is made of named parts from the start. So nothing has to be split out afterwards.' },
    { q: 'Can I download the stems on their own?', a: 'Yes, with Pro. In Downloads, open the Parts pack and press Get the parts. You get one zip with each part as its own WAV file. It also holds the full mix, a loop and a MIDI file. You can also ask for a version with only the parts you want.' },
    { q: 'Can I swap one instrument and keep the notes?', a: 'Yes. Ask for one instrument and only that line of the track changes. The notes, the drums and the other parts stay the same. Undo brings the old one back.' },
    { q: 'Which instruments can I ask for?', a: 'Piano, strings, guitars, flutes, brass, synths and drum machines. Also recorded Arabic sounds: oud, ney, darbuka and riq.' },
    { q: 'Do I need to know how to code?', a: 'No. Ask for changes in plain words. The code is there when you want to look.' },
  ],
  box: {
    heading: 'Make a track with stems',
    text: 'A groove is already typed in. Change the words, or press the button.',
    request: 'A funky groove with drums, bass, chords and a melody',
  },
};
