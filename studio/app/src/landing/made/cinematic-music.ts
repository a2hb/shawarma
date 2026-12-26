import { CREDITS, OWN_IT, type MadeFor } from './types';

export const CINEMATIC_MUSIC: MadeFor = {
  id: 'cinematic-music',
  path: '/make/cinematic-music',
  name: 'Cinematic music',
  blurb: 'Strings, drums and choirs for trailers and big moments.',
  title: 'AI cinematic music generator: free to start',
  description:
    'Make cinematic music for trailers, short films and games: strings that build, big drums, a choir. Describe the scene, hear it, then change it by asking.',
  h1: 'Cinematic music for your story',
  h1Tail: 'your story',
  theme: 'cinema',
  intro: [
    'Describe the scene, like "the hero sees the city for the first time". Or "a trailer that builds to a big hit". Shawarma writes it for strings, drums, brass and choir.',
    'Then direct it. Ask for a slower build, a quiet moment before the drums, or one last hit at the end.',
  ],
  songsHeading: 'Two more scenes',
  songs: [
    {
      own: {
        id: 'made-cinema-rise',
        emoji: '🎞️',
        name: 'The trailer',
        sound: '90 BPM, strings that build, drums and a choir',
        clipFrom: 2,
        code: `setcpm(22.5) // 90 BPM, C minor, a trailer that builds

const strings = note("<[c3,g3,eb4] [ab2,eb3,c4] [eb3,bb3,g4] [bb2,f3,d4]>").s("gm_string_ensemble_1").attack(.4).gain(.3)
const ostinato = note("<[c4 eb4 g4 eb4]*2 [c4 eb4 ab4 eb4]*2 [bb3 eb4 g4 eb4]*2 [bb3 d4 f4 d4]*2>")
  .s("gm_string_ensemble_1").decay(.1).sustain(.3).gain(.2)
const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ ~ ~ ~ [sd,lt] ~ ~ ~, <~ ~ ~ cr>").gain(.48).room(.6)
const brass = note("<[c3,g3] [ab2,eb3] [eb3,bb3] [bb2,f3]>").s("gm_trumpet").lpf(1500).gain(.2)
const choir = note("<[g4,c5] [ab4,c5] [g4,bb4] [f4,bb4]>").s("gm_choir_aahs").attack(.6).gain(.18)

arrange(
  [4, stack(strings, ostinato)],                        // the setup
  [8, stack(strings, ostinato, drums, brass, choir)],   // the rise
)
`,
      },
    },
    {
      own: {
        id: 'made-cinema-wonder',
        emoji: '🏔️',
        name: 'A new world',
        sound: '80 BPM, piano, strings and flute',
        clipFrom: 4,
        code: `setcpm(20) // 80 BPM, G major, a sense of wonder

const keys = note("<[g3 d4 b4 d4]*2 [e3 b3 g4 b3]*2 [c4 g4 e5 g4]*2 [d4 a4 f#5 a4]*2>").s("piano").room(.5).gain(.22)
const strings = note("<[g2,d3,b3] [e2,b2,g3] [c3,g3,e4] [d3,a3,f#4]>").s("gm_string_ensemble_1").attack(.8).gain(.24)
const flute = note("<[b5 ~ a5 g5] [e5 ~ ~ ~] [g5 ~ e5 c6] [a5 ~ ~ ~]>").s("gm_flute").room(.5).gain(.2)

arrange(
  [4, stack(keys)],                   // the door opens
  [8, stack(keys, strings, flute)],   // a new world
)
`,
      },
    },
    {
      own: {
        id: 'made-cinema-tension',
        emoji: '🕵️',
        name: 'The thriller',
        sound: '100 BPM, a ticking pulse and low strings',
        clipFrom: 4,
        code: `setcpm(25) // 100 BPM, F minor, a thriller scene

const pulse = note("f2*8").s("sawtooth").lpf(700).decay(.08).sustain(0).gain(.22)
const clock = s("rim*4").gain(.18)
const strings = note("<[f3,ab3,c4] [f3,ab3,db4] [e3,g3,c4] [f3,ab3,c4]>").s("gm_string_ensemble_1").attack(1).gain(.24)
const low = note("<f1 db1 c1 f1>").s("sawtooth").lpf(200).gain(.3)

arrange(
  [4, stack(pulse, clock)],                  // the clock runs
  [8, stack(pulse, clock, strings, low)],    // they are close
)
`,
      },
    },
  ],
  points: {
    heading: 'Made for big moments',
    items: [
      { icon: '🎻', title: 'An orchestra on call', text: 'Strings, brass, piano, choir and big drums. Ask for any of them in or out.' },
      { icon: '📈', title: 'Builds you can change', text: 'A quiet start, a rise, a hit. Ask for the build longer, the hit bigger or the end softer.' },
      { icon: '🎬', title: 'Yours to use', text: `${OWN_IT} ${CREDITS}` },
    ],
  },
  asks: ['a longer, slower build', 'one big hit at the end', 'take the choir out', 'make it sadder, in a minor key', 'add a quiet piano before the drums'],
  faq: [
    { q: 'Is it free?', a: 'Yes. Your first track needs no sign-up, and making, editing and sharing tracks is free. You download 3 MP3s a month. WAV and more downloads come with Pro.' },
    { q: 'Can I use it in my film or trailer?', a: `${OWN_IT} ${CREDITS}` },
    { q: 'Can it fit my edit?', a: 'Yes. Ask for a length in seconds, or a quiet section under the talking. Or ask for a hit at a set time.' },
  ],
  box: {
    heading: 'Make the music for your scene',
    text: 'A trailer that builds is already typed in. Describe your scene, or press the button.',
    request: 'Epic cinematic music that builds, strings, drums and a choir',
  },
};
