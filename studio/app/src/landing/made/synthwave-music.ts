import { CREDITS, OWN_IT, type MadeFor } from './types';

export const SYNTHWAVE_MUSIC: MadeFor = {
  id: 'synthwave-music',
  path: '/make/synthwave-music',
  name: 'Synthwave',
  blurb: 'Neon pads, a pulsing bass and a night drive.',
  title: 'Synthwave generator: make AI synthwave music online',
  description:
    'Make synthwave in your browser: warm pads, a pulsing bass, big drums with echo. Describe the drive, hear it, then change any part by asking.',
  h1: 'Synthwave for the night drive',
  h1Tail: 'the night drive',
  theme: 'synthwave',
  intro: [
    'Describe the scene, like "a neon city at 2 a.m.", and Shawarma makes the synthwave for it.',
    'You get wide pads, a bass that pulses in eighth notes and drums with a big room. Then change it while it plays. Ask for a slower tempo, a brighter lead or a longer build before the drums.',
  ],
  songsHeading: 'One more for the road',
  songs: [
    {
      own: {
        id: 'made-synth-drive',
        emoji: '🌃',
        name: 'Night drive',
        sound: '100 BPM, wide pads and a pulsing bass',
        clipFrom: 4,
        code: `setcpm(25) // 100 BPM, A minor, a night drive

const drums = s("bd ~ ~ ~, ~ ~ sd ~, hh*8").gain(.36).room(.3)
const bass = note("<[a1 a2]*4 [f1 f2]*4 [c2 c3]*4 [g1 g2]*4>").s("sawtooth").lpf(900).decay(.12).sustain(.3).gain(.3)
const pad = note("<[a3,c4,e4] [f3,a3,c4] [c4,e4,g4] [g3,b3,d4]>").s("supersaw").lpf(1800).attack(.3).release(.8).gain(.14)
const lead = note("<[e5 ~ d5 c5] [a4 ~ ~ ~] [g5 ~ e5 d5] [d5 ~ ~ ~]>").s("sawtooth").lpf(2600).delay(.35).room(.4).gain(.12)

arrange(
  [4, stack(bass, pad)],                // the highway
  [8, stack(drums, bass, pad, lead)],   // full speed
)
`,
      },
    },
    {
      own: {
        id: 'made-synth-sunset',
        emoji: '🌅',
        name: 'Neon sunset',
        sound: '84 BPM, electric piano and a soft lead',
        clipFrom: 4,
        code: `setcpm(21) // 84 BPM, D major, a neon sunset

const drums = s("bd ~ ~ bd, ~ ~ sd ~, [~ hh]*4").gain(.32).room(.4)
const keys = note("<[d3,f#3,a3,c#4] [b2,d3,f#3,a3] [g2,b2,d3,f#3] [a2,c#3,e3,g3]>").s("gm_epiano1").gain(.32).room(.4)
const bass = note("<d2 b1 g1 a1>").s("sawtooth").lpf(500).gain(.32)
const lead = note("<[f#5 ~ e5 ~] [d5 ~ ~ a4] [b4 ~ d5 ~] [c#5 ~ ~ ~]>").s("gm_lead_2_sawtooth").delay(.3).gain(.18)

arrange(
  [4, stack(keys, bass)],                // the sun goes down
  [8, stack(drums, keys, bass, lead)],   // the city lights
)
`,
      },
    },
  ],
  points: {
    heading: 'Made for the neon hours',
    items: [
      { icon: '🌆', title: 'The sound you know', text: 'Wide pads, a bass that pulses, drums with a big room and an echo on the lead.' },
      { icon: '🎛️', title: 'Every part can change', text: 'Ask for a darker pad, a slower bass or no lead at all. The rest stays the same.' },
      { icon: '🎬', title: 'Yours to use', text: `${OWN_IT} ${CREDITS}` },
    ],
  },
  asks: ['darker, more like a chase', 'slower, about 85 BPM', 'add a long build before the drums', 'a brighter lead with more echo', 'take the drums out for the intro'],
  faq: [
    { q: 'Is it free?', a: 'Yes. Your first track needs no sign-up, and making, editing and sharing tracks is free.' },
    { q: 'Can I make darker synthwave, like darkwave?', a: 'Yes. Ask for it darker, slower or with a harder bass, and the track changes while it plays.' },
    { q: 'Can I use it in my videos?', a: `${OWN_IT} ${CREDITS}` },
  ],
  box: {
    heading: 'Make your own synthwave',
    text: 'A night drive is already typed in. Describe yours, or press the button.',
    request: 'Synthwave for a night drive, warm pads, a pulsing bass and a bright lead',
  },
};
