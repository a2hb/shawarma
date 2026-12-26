import { HALLOWEEN_SONGS } from './songs/halloween';
import { CREDITS, OWN_IT, type MadeFor } from './types';

export const HORROR_MUSIC: MadeFor = {
  id: 'horror-music',
  path: '/make/horror-music',
  name: 'Horror music',
  blurb: 'Drones and cold strings for scary scenes, and a Halloween party track.',
  title: 'AI horror music generator: scary background music',
  description:
    'Make scary background music for games, videos, stories or a Halloween party: low drones, a heartbeat, cold strings. Change it by asking.',
  h1: 'Horror music that creeps in',
  h1Tail: 'creeps in',
  theme: 'halloween',
  intro: [
    'Describe the scene, like "a dark hallway, something is behind the door". Shawarma makes music for it: a low drone, a slow heartbeat, strings that do not resolve.',
    'Then make it worse. Ask for more silence, a louder heartbeat, or a sudden hit when the door opens.',
  ],
  songsHeading: 'Two more to be afraid of',
  songs: [
    {
      own: {
        id: 'made-horror-hallway',
        emoji: '🚪',
        name: 'The hallway',
        sound: '60 BPM, a low drone and a heartbeat',
        clipFrom: 4,
        code: `setcpm(15) // 60 BPM, a dark hallway

const drone = note("<[c2,c#2] [c2,d2]>").s("sawtooth").lpf(300).attack(1).release(2).gain(.22)
const heart = s("bd ~ bd ~ ~ ~ ~ ~").lpf(400).gain(.5)
const strings = note("<[c4,f#4] [b3,f4] [c4,g4] [c#4,g4]>").s("gm_string_ensemble_1").attack(1).release(2).gain(.18)
const bell = note("<[~ ~ c6 ~] [~ ~ ~ ~] [~ f#5 ~ ~] [~ ~ ~ ~]>").s("glockenspiel").room(.9).delay(.5).gain(.1)

arrange(
  [4, stack(drone, heart)],                  // something is wrong
  [8, stack(drone, heart, strings, bell)],   // it is in the house
)
`,
      },
    },
    {
      own: {
        id: 'made-horror-chase',
        emoji: '🏃',
        name: 'The chase',
        sound: '150 BPM, toms and sharp string stabs',
        clipFrom: 2,
        code: `setcpm(37.5) // 150 BPM, D minor, a chase

const drums = s("bd*4, ~ ~ sd ~, [lt mt]*2, hh*8").gain(.4)
const bass = note("<[d1 d2]*4 [d1 d2]*4 [bb0 bb1]*4 [a0 a1]*4>").s("sawtooth").lpf(600).gain(.3)
const stabs = note("<[d4,f4,g#4] [d4,f4,a4] [d4,f4,g#4] [c#4,e4,g4]>").s("gm_string_ensemble_1").struct("x ~ ~ x ~ ~ x ~").gain(.3)
const siren = note("<d5 eb5 d5 c#5>").s("sine").gain(.08).room(.5)

arrange(
  [2, stack(bass, siren)],                  // it sees you
  [8, stack(drums, bass, stabs, siren)],    // run
)
`,
      },
    },
    {
      own: {
        id: 'made-horror-music-box',
        emoji: '🎠',
        name: 'The music box',
        sound: '72 BPM, a music box in an empty room',
        clipFrom: 4,
        code: `setcpm(18) // 72 BPM, E minor, a music box in an empty room

const box = note("<[e5 g5 b5 g5] [d#5 f#5 a5 f#5] [e5 g5 b5 g5] [c5 e5 g5 e5]>").s("glockenspiel").room(.6).gain(.22)
const low = note("<e2 d#2 e2 c2>").s("gm_pad_warm").attack(.8).release(2).lpf(600).gain(.24)
const breath = s("pink").lpf(800).hpf(200).gain(.03)

arrange(
  [4, stack(box)],                // the lid opens
  [8, stack(box, low, breath)],   // the room goes cold
)
`,
      },
    },
  ],
  more: [{
    heading: 'For a Halloween party',
    text: 'A haunted-house dance track. Make two versions: slow and creepy for the door, and 128 BPM for the dance floor.',
    songs: HALLOWEEN_SONGS,
  }],
  points: {
    heading: 'Made to scare',
    items: [
      { icon: '🫀', title: 'Tension that builds', text: 'Start with a drone and a heartbeat, then ask for more: strings, a bell, a hit.' },
      { icon: '🔇', title: 'Silence is a sound too', text: 'Ask for gaps, a slower pulse or one part alone. Fear needs room.' },
      { icon: '🎮', title: 'Yours to use', text: `${OWN_IT} ${CREDITS}` },
    ],
  },
  asks: ['add a sudden hit at the end', 'slower and quieter', 'make the heartbeat faster', 'add a music box', 'add thunder in the quiet part'],
  faq: [
    { q: 'Is it free?', a: 'Yes. Your first track needs no sign-up, and making, editing and sharing tracks is free.' },
    { q: 'Can I use it in my horror game or video?', a: `${OWN_IT} ${CREDITS}` },
    { q: 'Can I play it at a Halloween party?', a: 'Yes. Open the party track, press play and leave it on repeat. It plays as long as the page is open. Or share it with a link, so friends can play it or change it.' },
    { q: 'Can it repeat under a scene?', a: 'Yes. Each part is whole bars long, so it repeats cleanly. Want less repeating? Ask for a longer track with a few sections.' },
  ],
  box: {
    heading: 'Make your own horror music',
    text: 'A dark scene is already typed in. Describe yours, or press the button.',
    request: 'Slow horror background music, a low drone, a heartbeat and cold strings',
  },
};
