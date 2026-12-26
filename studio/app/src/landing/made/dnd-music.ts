import type { MadeFor } from './types';

export const DND_MUSIC: MadeFor = {
  id: 'dnd-music',
  path: '/make/dnd-music',
  name: 'D&D music',
  blurb: 'Tavern, forest and dungeon music for your table.',
  title: 'D&D music maker: tavern, forest and dungeon music',
  description:
    'Make tavern, forest and dungeon music for your D&D game. Describe the scene, hear it loop, then change it by asking: darker, slower, more rain.',
  h1: 'Music for your D&D table',
  h1Tail: 'D&D table',
  theme: 'tavern',
  door: { href: '/table', text: 'Open the game table' },
  intro: [
    'Describe the scene your players are in, and Shawarma makes music for it. It keeps playing for as long as the scene lasts.',
    'Then change it by asking. Darker when the dragon wakes. Slower for the long walk. More rain on the tavern roof.',
  ],
  songsHeading: 'Two more scenes',
  songs: [
    {
      own: {
        id: 'made-dnd-tavern',
        emoji: '🍺',
        name: 'Tavern at night',
        sound: 'a jig on guitar and flute, rain outside',
        clipFrom: 4,
        code: `setcpm(34) // a jig in 6/8, D dorian

const rain = s("pink").hpf(1200).lpf(5000).gain(.04)
const drum = s("framedrum").struct("x ~ x x ~ x").gain("[.6 .3 .35 .5 .3 .35]")
// the lute part: chords on a nylon guitar
const lute = note("<[d3,a3,d4] [c3,g3,c4] [d3,a3,d4] [a2,e3,a3]>")
  .s("gm_acoustic_guitar_nylon").struct("x ~ x x ~ x").gain(.45)
const tune = note("<[d5 e5 f5 a5 g5 f5] [e5 d5 c5 d5 e5 g5] [f5 e5 d5 a4 d5 f5] [e5 c#5 a4 e5 d5 ~]>")
  .s("gm_flute").gain(.28).room(.5)

arrange(
  [4, stack(rain, lute)],              // the door opens
  [8, stack(rain, drum, lute, tune)],  // the band plays
)
`,
      },
    },
    {
      own: {
        id: 'made-dnd-forest',
        emoji: '🌲',
        name: 'Forest path',
        sound: 'harp, flute and birds, calm',
        clipFrom: 4,
        code: `setcpm(18) // 72 BPM, a calm forest, G major

const pad = note("<[g2,d3,b3] [e2,b2,g3] [c3,g3,e4] [d3,a3,f#4]>")
  .s("gm_pad_warm").attack(1).release(2).gain(.2)
const harp = note("<[g3 b3 d4 b3 g4 d4 b3 d4] [e3 g3 b3 g3 e4 b3 g3 b3] [c3 e3 g3 e3 c4 g3 e3 g3] [d3 f#3 a3 f#3 d4 a3 f#3 a3]>")
  .s("harp").gain(.32).room(.6)
const flute = note("<[b4 ~ d5 ~] [e5 ~ d5 b4] [c5 ~ e5 g5] [f#5 ~ ~ ~]>").s("gm_flute").gain(.24).room(.6)
const birds = note("<[~ g6 ~ a6] ~ [~ ~ d7 b6] ~>").s("sine").decay(.08).sustain(0).gain(.06).delay(.3)

arrange(
  [4, stack(pad, harp)],                 // into the trees
  [8, stack(pad, harp, flute, birds)],   // the path opens up
)
`,
      },
    },
    {
      own: {
        id: 'made-dnd-dungeon',
        emoji: '🕯️',
        name: 'Dungeon crawl',
        sound: 'low drones, slow drums, water dripping',
        clipFrom: 4,
        code: `setcpm(15) // 60 BPM, a dungeon, D minor

const drone = note("<[d2,a2] [d2,a2] [bb1,f2] [a1,e2]>").s("sawtooth").lpf(400).attack(1).release(2).gain(.16)
const drums = s("<[lt ~ ~ ~ lt ~ ~ ~] [lt ~ ~ lt ~ ~ ~ ~]>").gain(.5).room(.7)
// water dripping somewhere in the dark
const drip = note("<[~ a5 ~ ~] [~ ~ ~ d6] [~ f5 ~ ~] [~ ~ e6 ~]>").s("kalimba").gain(.28).delay(.5).room(.8)
const choir = note("<d4 d4 bb3 [a3 c#4]>").s("gm_choir_aahs").attack(.8).release(2).gain(.18).room(.8)

arrange(
  [4, stack(drone, drip)],                 // the stairs down
  [8, stack(drone, drums, drip, choir)],   // something is down here
)
`,
      },
    },
  ],
  points: {
    heading: 'Made for game night',
    items: [
      { icon: '🔁', title: 'It loops', text: 'Leave it playing for the whole scene. It plays as long as the page is open.' },
      { icon: '📜', title: 'It changes with the story', text: 'Ask for a fight version of the tavern track, or the forest at night.' },
      { icon: '🤫', title: 'No vocals', text: 'Instrumentals only, so the music never talks over your players.' },
    ],
  },
  asks: ['make the tavern louder and busier, a fight just started', 'add thunder to the forest', 'make the dungeon darker and slower', 'add a war drum for the boss', 'make it last the whole session without repeating too much'],
  faq: [
    { q: 'Can I play it during my game?', a: 'Yes. The game table has scenes, ambience and effects ready to tap, with no account. Or play your own track and share its link.' },
    { q: 'Can I make music for my own scenes?', a: 'Yes. Describe any scene: a desert market, a ship in a storm, a quiet temple. Then change it by asking.' },
    { q: 'Does it have vocals?', a: 'No. Shawarma makes instrumentals only, which is what most tables want under the talking.' },
  ],
  box: {
    heading: 'Make music for your next scene',
    text: 'The tavern is already typed in. Change it to your scene, or press the button.',
    request: 'A tavern at night, lute and rain',
  },
};
