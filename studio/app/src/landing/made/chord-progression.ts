import { CHORD_TOOL, comboOf } from './tools';
import type { MadeFor } from './types';

// The chord tool: pick a key and a mood, hear the four chords at once (made/tools.ts), then make a song on them.
export const CHORD_PROGRESSION: MadeFor = {
  id: 'chord-progression',
  path: '/tools/chord-progression',
  name: 'Chord progression maker',
  blurb: 'Pick a key and a mood, hear the chords, free.',
  title: 'Free chord progression generator: hear it, then a track',
  description:
    'A free chord progression tool. Pick a key and a mood, and hear four chords at once, no sign-up. Then ask for a full track.',
  h1: 'Hear a chord progression. Make it a track.',
  h1Tail: 'Make it a track.',
  theme: 'keys',
  intro: [
    'Pick a key and a mood. The tool plays four chords that fit, with a bass and soft drums, and shows their names.',
    'Like them? Press "Make it a track". Shawarma writes a whole track on those chords, with a melody, drums and sections that change.',
  ],
  tool: CHORD_TOOL,
  songsHeading: 'Tracks made on a progression',
  songs: [
    {
      own: {
        id: 'made-chords-pop',
        emoji: '🎤',
        name: 'Four-chord pop',
        sound: 'C G Am F, with a piano melody',
        clipFrom: 4,
        code: `setcpm(25) // 100 BPM, C major: C G Am F

const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ ~ sd ~, hh*8").gain(.32)
const chords = note("<[c3,e3,g3] [g3,b3,d4] [a3,c4,e4] [f3,a3,c4]>").s("piano").struct("x ~ x x ~ x x ~").gain(.3)
const bass = note("<c2 g1 a1 f1>").s("gm_electric_bass_finger").gain(.42)
const melody = note("<[e5 ~ d5 c5] [d5 ~ b4 g4] [c5 ~ e5 a5] [a5 g5 f5 ~]>").s("gm_epiano1").gain(.24).delay(.2)

arrange(
  [4, stack(chords, bass)],                    // the chords
  [8, stack(drums, chords, bass, melody)],     // the song
)
`,
      },
    },
    {
      own: {
        id: 'made-chords-jazz',
        emoji: '🎷',
        name: 'Jazz two-five-one',
        sound: 'Dm7 G7 Cmaj7, swung, electric piano',
        clipFrom: 4,
        code: `setcpm(24) // 96 BPM, C major: Dm7 G7 Cmaj7 Cmaj7

const keys = note("<[d3,f3,a3,c4] [g2,b2,d3,f3] [c3,e3,g3,b3] [c3,e3,g3,b3]>").s("gm_epiano1").struct("x ~ ~ x ~ x ~ ~").gain(.32).room(.3)
const bass = note("<[d2 f2 a2 c3] [g1 b1 d2 f2] [c2 e2 g2 b2] [c2 g1 a1 b1]>").s("gm_acoustic_bass").gain(.45)
const drums = s("~ hh ~ hh, rim ~ ~ ~ ~ ~ rim ~").gain(.24)
const vibes = note("<[f5 e5 d5 c5] [b4 ~ d5 f5] [e5 ~ ~ g5] [~ ~ ~ ~]>").s("vibraphone").gain(.2)

arrange(
  [4, stack(keys, bass)],                  // the changes
  [8, stack(keys, bass, drums, vibes)],    // the tune
)
`,
      },
    },
  ],
  points: {
    heading: 'How it works',
    steps: true,
    items: [
      { icon: '🎹', title: 'Pick a key and a mood', text: 'Happy, sad, dreamy or tense, in C, E or G. The chords play at once, no sign-up.' },
      { icon: '🔊', title: 'Hear the chords', text: 'Four chords with their names and their place in the key, like I, V, vi and IV.' },
      { icon: '🎶', title: 'Make it a track', text: 'Press "Make it a track". The chords go into the box below, ready to become a whole track.' },
    ],
  },
  asks: ['add a melody on top', 'play the chords on a guitar', 'slower, and in a minor key', 'add a bridge with new chords', 'make the last chord ring out'],
  faq: [
    { q: 'Is it free?', a: 'Yes. The chord tool needs no sign-up, and so does your first track. Making, editing and sharing tracks is free.' },
    { q: 'What do I, V, vi and IV mean?', a: 'They are the chords\' places in the key. In C major, I is C, V is G, vi is A minor and IV is F. The same numbers work in every key.' },
    { q: 'Can I use other chords?', a: 'Yes. Type your own chords in the box below, like "a track on Dm F C G". Shawarma makes a track on them.' },
  ],
  box: {
    heading: 'Make a track on your chords',
    text: 'The first progression is already typed in. Pick another above, or change the words.',
    request: comboOf(CHORD_TOOL, ...CHORD_TOOL.first).request,
  },
};
