import { CREDITS, OWN_IT, type MadeFor } from './types';

export const CHIPTUNE_MUSIC: MadeFor = {
  id: 'chiptune-music',
  path: '/make/chiptune-music',
  name: 'Chiptune and 8-bit music',
  blurb: 'Square leads and crunchy drums, like an old game machine.',
  title: 'Chiptune generator online: free 8-bit music maker',
  description:
    'Make chiptune and 8-bit music in your browser. Describe the level, hear square leads and crunchy drums, then change any part by asking. Free to start.',
  h1: '8-bit music, made by asking',
  h1Tail: 'made by asking',
  theme: 'pixel',
  intro: [
    'Describe the music you want, like "a fast 8-bit level" or "a sad dungeon tune". Shawarma makes it with the sounds of old game machines.',
    'You hear square waves, a triangle bass and crunchy drums. Then ask for changes while it plays: faster, a new melody, less noise in the drums.',
  ],
  songsHeading: 'Two more in 8-bit',
  songs: [
    {
      own: {
        id: 'made-chip-overworld',
        emoji: '🗺️',
        name: 'Overworld',
        sound: '150 BPM, square arpeggios and a bright lead',
        clipFrom: 4,
        code: `setcpm(37.5) // 150 BPM, G major, an 8-bit overworld

const drums = s("bd ~ sd ~, [~ hh]*4").crush(5).gain(.34)
const bass = note("<[g2 g3]*4 [e2 e3]*4 [c2 c3]*4 [d2 d3]*4>").s("triangle").gain(.45)
const arp = note("<[g4 b4 d5 b4]*2 [e4 g4 b4 g4]*2 [c4 e4 g4 e4]*2 [d4 f#4 a4 f#4]*2>")
  .s("square").decay(.08).sustain(.2).lpf(4000).gain(.08)
const lead = note("<[d5 ~ g5 ~ b5 ~ a5 g5] [e5 ~ g5 ~ b5 ~ ~ ~] [c5 ~ e5 ~ g5 ~ a5 g5] [f#5 ~ a5 ~ d6 ~ ~ ~]>")
  .s("square").decay(.12).sustain(.4).gain(.1)

arrange(
  [4, stack(drums, bass, arp)],        // the map
  [8, stack(drums, bass, arp, lead)],  // the adventure
)
`,
      },
    },
    {
      own: {
        id: 'made-chip-dungeon',
        emoji: '🗝️',
        name: 'Dungeon',
        sound: '120 BPM, A minor, a slow square arpeggio',
        clipFrom: 4,
        code: `setcpm(30) // 120 BPM, A minor, an 8-bit dungeon

const drums = s("bd ~ ~ bd ~ ~ sd ~, hh*8").crush(4).gain(.3)
const bass = note("<a1 a1 f1 g1>").s("triangle").struct("x x ~ x x ~ x ~").gain(.45)
const arp = note("<[a3 c4 e4 a4]*2 [a3 c4 e4 a4]*2 [f3 a3 c4 f4]*2 [g3 b3 d4 g4]*2>")
  .s("square").decay(.07).sustain(.15).lpf(2500).gain(.08)
const lead = note("<[e5 ~ ~ c5 ~ ~ b4 ~] [a4 ~ ~ ~ ~ ~ ~ ~] [c5 ~ ~ a4 ~ ~ f4 ~] [g4 ~ b4 ~ d5 ~ ~ ~]>")
  .s("square").decay(.2).sustain(.3).lpf(3000).gain(.08)

arrange(
  [4, stack(bass, arp)],               // the door opens
  [8, stack(drums, bass, arp, lead)],  // deeper in
)
`,
      },
    },
    {
      own: {
        id: 'made-chip-title',
        emoji: '⭐',
        name: 'Title screen',
        sound: '128 BPM, C major, a big chord stab',
        clipFrom: 2,
        code: `setcpm(32) // 128 BPM, C major, a title screen

const drums = s("bd*2, ~ sd, hh*8").crush(6).gain(.3)
const bass = note("<[c2 c3]*4 [a1 a2]*4 [f1 f2]*4 [g1 g2]*4>").s("triangle").gain(.42)
const chords = note("<[c4,e4,g4] [a3,c4,e4] [f3,a3,c4] [g3,b3,d4]>")
  .s("square").struct("x ~ x ~ x ~ x ~").decay(.1).sustain(.1).lpf(3000).gain(.06)
const lead = note("<[c5 e5 g5 c6] [a5 g5 e5 c5] [f5 a5 c6 a5] [g5 ~ ~ ~]>").s("square").decay(.15).sustain(.4).gain(.1)

arrange(
  [2, stack(lead)],                         // press start
  [8, stack(drums, bass, chords, lead)],    // the title
)
`,
      },
    },
  ],
  points: {
    heading: 'Made like the old games',
    items: [
      { icon: '👾', title: 'The real 8-bit sounds', text: 'Square and triangle waves and crunchy drums, the sounds old game machines made.' },
      { icon: '🔁', title: 'Loops that come back round', text: 'Each part is whole bars long, so the music comes back round on the beat in your game.' },
      { icon: '🗝️', title: 'Yours to use', text: `${OWN_IT} ${CREDITS}` },
    ],
  },
  asks: ['faster, about 170 BPM', 'a happier melody', 'more crunch in the drums', 'add an echo to the lead', 'make a short jingle for when you win'],
  faq: [
    { q: 'Is it free?', a: 'Yes. Your first track needs no sign-up, and making, editing and sharing tracks is free.' },
    { q: 'Does it sound like a real old game?', a: 'It uses the same kinds of sound: square and triangle waves, noise and short, crunchy drums. Ask for "more like an old handheld" and it changes.' },
    { q: 'Can I use the music in my game?', a: `${OWN_IT} ${CREDITS}` },
    { q: 'Do I need to know music?', a: 'No. Say what you want to hear in your own words, then ask for changes the same way.' },
  ],
  box: {
    heading: 'Make your own 8-\u2060bit track',
    text: 'A platformer level is already typed in. Describe yours, or press the button.',
    request: 'An upbeat 8-bit chiptune for a platformer level, square lead and triangle bass',
  },
};
