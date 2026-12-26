// Slow ambient tracks. Its page was folded into another one (shared/src/movedPages.ts). The ids stay: /open?example=
// links to them were sent.
import type { MadeSongRef } from '../types';

export const AMBIENT_SONGS = [
  {
    own: {
      id: 'made-ambient-aurora',
      emoji: '🌌',
      name: 'Northern lights',
      sound: '48 BPM, warm pads and soft bells',
      clipFrom: 4,
      code: `setcpm(12) // 48 BPM, E major, slow light in the sky

const pad = note("<[e3,b3,g#4] [c#3,g#3,e4] [a2,e3,c#4] [b2,f#3,d#4]>").s("gm_pad_warm").attack(2).release(3).gain(.26)
const air = s("pink").lpf(1200).hpf(300).gain(.025)
const bells = note("<[b5 ~ ~ g#5] [~ e5 ~ ~] [c#6 ~ ~ ~] [~ ~ d#5 ~]>").s("vibraphone").room(.9).delay(.4).gain(.12)

arrange(
  [4, stack(pad, air)],          // the first light
  [8, stack(pad, air, bells)],   // the sky moves
)
`,
    },
  },
  {
    own: {
      id: 'made-ambient-tide',
      emoji: '🌊',
      name: 'The tide',
      sound: '56 BPM, piano over strings and water',
      clipFrom: 4,
      code: `setcpm(14) // 56 BPM, D major, the tide comes in

const water = s("brown").lpf(500).gain(.04)
const strings = note("<[d3,a3] [b2,f#3] [g2,d3] [a2,e3]>").s("gm_string_ensemble_1").attack(1.5).release(2).gain(.16)
const keys = note("<[d4 a4 f#5 a4] [b3 f#4 d5 f#4] [g3 d4 b4 d4] [a3 e4 c#5 e4]>").s("piano").room(.8).gain(.22)

arrange(
  [4, stack(water, strings)],         // low tide
  [8, stack(water, strings, keys)],   // the water rises
)
`,
    },
  },
] as const satisfies readonly MadeSongRef[];
