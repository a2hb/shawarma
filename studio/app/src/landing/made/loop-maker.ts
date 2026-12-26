import { comboOf, LOOP_TOOL } from './tools';
import type { MadeFor } from './types';

// The loop tool: pick a style and a tempo, hear the loop at once (made/tools.ts), then make a song from it.
export const LOOP_MAKER: MadeFor = {
  id: 'loop-maker',
  path: '/tools/loop-maker',
  name: 'Loop and beat maker',
  blurb: 'Pick a style and a tempo, hear the loop, free.',
  title: 'Free AI music loop and beat maker: hear it now',
  description:
    'A free loop and beat maker: pick lofi, house, trap or drum and bass, and a tempo. Hear it at once, no sign-up, then make it a track.',
  h1: 'Pick a loop. Hear it. Make it a track.',
  h1Tail: 'Make it a track.',
  theme: 'looper',
  intro: [
    'Pick a style and a tempo. The tool plays a loop at once: drums, a bass and one more part. It shows the beat on 16 steps.',
    'Then press "Make it a track". Shawarma takes the loop and makes a whole track: an intro, a drop, an ending, all by asking.',
  ],
  tool: LOOP_TOOL,
  songsHeading: 'Loops made into tracks',
  songs: [
    {
      own: {
        id: 'made-loop-funk',
        emoji: '🕺',
        name: 'Funk loop',
        sound: '104 BPM, slap bass, guitar and claps',
        clipFrom: 2,
        code: `setcpm(26) // 104 BPM, E minor, a funk loop

const drums = s("bd ~ ~ bd ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~, ~ ~ ~ ~ cp ~ ~ ~ ~ ~ ~ ~ cp ~ ~ ~, hh*16").gain(.34)
const bass = note("<[e2 ~ e3 ~ ~ e2 g2 ~ a2 ~ e2 ~ d3 ~ b2 ~]>").s("gm_slap_bass_1").gain(.4)
const guitar = note("<[e4,g4,b4,d5] [a3,c#4,e4,g4]>").s("gm_electric_guitar_muted").struct("~ x ~ x x ~ x ~").gain(.28)

arrange(
  [2, stack(drums, bass)],            // the groove
  [8, stack(drums, bass, guitar)],    // the guitar comes in
)
`,
      },
    },
    {
      own: {
        id: 'made-loop-afro',
        emoji: '🥁',
        name: 'Afrobeat loop',
        sound: '108 BPM, shakers, toms and a marimba',
        clipFrom: 2,
        code: `setcpm(27) // 108 BPM, G minor, an afrobeat loop

const drums = s("bd ~ ~ bd ~ ~ bd ~ ~ ~ bd ~ ~ ~ ~ ~, ~ ~ ~ ~ rim ~ ~ rim ~ ~ ~ ~ rim ~ ~ ~, sh*16, ~ ~ lt ~ ~ mt ~ ~ ~ ~ lt ~ ~ ~ ht ~").gain(.34)
const bass = note("<[g1 ~ ~ g2 ~ ~ bb1 ~] [c2 ~ ~ c3 ~ ~ d2 ~]>").s("gm_electric_bass_finger").gain(.42)
const marimba = note("<[g4 bb4 d5 bb4 g4 d5 bb4 g4] [c5 eb5 g5 eb5 c5 g5 eb5 c5]>").s("marimba").gain(.28)

arrange(
  [2, stack(drums, bass)],              // the rhythm
  [8, stack(drums, bass, marimba)],     // the marimba comes in
)
`,
      },
    },
  ],
  points: {
    heading: 'How it works',
    steps: true,
    items: [
      { icon: '🎛️', title: 'Pick a style and a tempo', text: 'Lofi, house, trap or drum and bass, slower or faster. It plays at once, no sign-up.' },
      { icon: '🔁', title: 'Hear the loop', text: 'Drums, a bass and one more part, with the beat shown on 16 steps.' },
      { icon: '🎶', title: 'Make it a track', text: 'Press "Make it a track". The loop goes into the box below, ready to become a whole track.' },
    ],
  },
  asks: ['add an intro and a drop', 'busier hi-hats', 'make the bass louder', 'add a melody on top', 'make it two minutes long'],
  faq: [
    { q: 'Is it free?', a: 'Yes. The loop tool needs no sign-up, and so does your first track. Making, editing and sharing tracks is free.' },
    { q: 'Can I get the loop as a file?', a: 'Yes. On Free you download 3 MP3s a month. With Pro you download every track as WAV and MP3.' },
    { q: 'Can I edit the beat myself?', a: 'Yes. Every loop is a short line of text, like "bd ~ sd ~". Open it in the editor and change it, or ask for the change.' },
  ],
  box: {
    heading: 'Make a track from your loop',
    text: 'The first loop is already typed in. Pick another above, or change the words.',
    request: comboOf(LOOP_TOOL, ...LOOP_TOOL.first).request,
  },
};
