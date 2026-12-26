// Tracks for a YouTube video (made/video-background-music.ts). Its page was folded into another one
// (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

export const YOUTUBE_SONGS = [
  {
    own: {
      id: 'made-youtube-chapters',
      emoji: '▶️',
      name: 'Vlog in chapters',
      sound: '104 BPM, bright keys and claps, an intro and an outro',
      clipFrom: 2,
      code: `setcpm(26) // 104 BPM, G major, a vlog with chapters

const keys = note("<[g3,b3,d4] [e3,g3,b3] [c3,e3,g3] [d3,f#3,a3]>").s("gm_epiano1").struct("x ~ x ~ x ~ x x").gain(.32)
const bass = note("<[g1 ~ g2 ~] [e1 ~ e2 ~] [c2 ~ c2 g1] [d2 ~ d2 a1]>").s("gm_electric_bass_finger").gain(.4)
const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ cp ~ cp, [~ hh]*4").gain(.34)
const hook = note("<[d5 b4 g4 b4] [~ g4 b4 e5] [e5 c5 g4 c5] [f#5 ~ d5 ~]>").s("vibraphone").gain(.2).delay(.2)
const end = note("[g3,b3,d4,g4]").s("gm_epiano1").gain(.34).room(.5)

arrange(
  [2, stack(keys, bass)],                 // the intro
  [8, stack(keys, bass, drums, hook)],    // chapter one
  [4, stack(keys, bass)],                 // under your voice
  [1, stack(end)],                        // the outro
)
`,
    },
  },
  {
    own: {
      id: 'made-youtube-tutorial',
      emoji: '🧑‍💻',
      name: 'Tutorial bed',
      sound: '90 BPM, soft piano and a light beat, under a voice',
      clipFrom: 2,
      code: `setcpm(22.5) // 90 BPM, F major, quiet under a voice

const keys = note("<[f3,a3,c4] [d3,f3,a3] [bb2,d3,f3] [c3,e3,g3]>").s("piano").struct("x ~ ~ x ~ ~ x ~").gain(.26).room(.3)
const bass = note("<f2 d2 bb1 c2>").s("triangle").lpf(500).gain(.36)
const drums = s("bd ~ ~ ~ ~ ~ bd ~, ~ ~ rim ~, [~ hh]*4").gain(.22)

arrange(
  [2, stack(keys, bass)],          // the hello
  [8, stack(keys, bass, drums)],   // the steps
)
`,
    },
  },
  {
    own: {
      id: 'made-youtube-review',
      emoji: '📦',
      name: 'Unboxing',
      sound: '118 BPM, muted guitar, synth bass and a snap',
      clipFrom: 0,
      code: `setcpm(29.5) // 118 BPM, A minor, a product review

const guitar = note("<[a3 e4 a3 c4]*2 [f3 c4 f3 a3]*2 [c4 g4 c4 e4]*2 [g3 d4 g3 b3]*2>").s("gm_electric_guitar_muted").gain(.3)
const bass = note("<[a1 a1 ~ a2] [f1 f1 ~ f2] [c2 c2 ~ c3] [g1 g1 ~ g2]>").s("gm_synth_bass_1").gain(.34)
const drums = s("bd*4, ~ cp ~ cp, hh*8").gain(.32)

arrange(
  [8, stack(guitar, bass, drums)],   // the box opens
)
`,
    },
  },
] as const satisfies readonly MadeSongRef[];
