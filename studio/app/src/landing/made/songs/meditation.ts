// Tracks to breathe and sleep to. Its page was folded into another one (shared/src/movedPages.ts). The ids stay:
// /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

export const MEDITATION_SONGS = [
  {
    own: {
      id: 'made-meditate-breath',
      emoji: '🧘',
      name: 'Breathe',
      sound: 'a soft drone, a singing bowl and voices',
      clipFrom: 4,
      code: `setcpm(15) // 60 BPM, C major, breathe in for four, out for four

const drone = note("[c2,g2]").s("gm_pad_warm").attack(3).release(4).lpf(800).gain(.28)
const bowl = note("<c5 ~ g4 ~>").s("vibraphone").room(.9).release(4).gain(.14)
const voices = note("<[e4,g4,c5] [d4,g4,b4]>").s("gm_choir_aahs").attack(2).release(3).gain(.12)

arrange(
  [4, stack(drone)],                 // settle in
  [8, stack(drone, bowl, voices)],   // breathe
)
`,
    },
  },
  {
    own: {
      id: 'made-meditate-sleep',
      emoji: '🌙',
      name: 'Before sleep',
      sound: '52 BPM, slow piano, a warm pad and rain',
      clipFrom: 4,
      code: `setcpm(13) // 52 BPM, F major, soft enough to sleep to

const rain = s("pink").hpf(1500).lpf(4000).gain(.03)
const pad = note("<[f2,c3,a3] [d2,a2,f3] [bb1,f2,d3] [c2,g2,e3]>").s("gm_pad_warm").attack(2).release(3).gain(.2)
const keys = note("<[f4 ~ c5 ~] [a4 ~ ~ ~] [d4 ~ a4 ~] [c5 ~ ~ ~]>").s("piano").lpf(1500).room(.8).gain(.18)

arrange(
  [4, stack(rain, pad)],         // lights out
  [8, stack(rain, pad, keys)],   // drifting off
)
`,
    },
  },
] as const satisfies readonly MadeSongRef[];
