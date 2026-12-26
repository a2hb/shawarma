// Podcast intros and a bed to talk over (made/video-background-music.ts). Its page was folded into another one
// (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

export const PODCAST_SONGS = [
  {
    own: {
      id: 'made-podcast-upbeat',
      emoji: '🎙️',
      name: 'Friendly intro',
      sound: '110 BPM, claps, keys and a last chord',
      clipFrom: 0,
      code: `setcpm(27.5) // 110 BPM, F major, a short intro with an ending

const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ cp ~ cp, sh*8").gain(.36)
const keys = note("<[f3,a3,c4] [d3,f3,a3] [bb2,d3,f3] [c3,e3,g3]>").s("gm_epiano1").struct("x ~ x ~ ~ x ~ ~").gain(.34)
const bass = note("<[f1 ~ f2 ~] [d1 ~ d2 ~] [bb0 ~ bb1 ~] [c1 ~ c2 ~]>").s("gm_electric_bass_finger").gain(.42)
const hook = note("<[c5 a4 c5 f5] [~ d5 ~ ~] [d5 bb4 d5 f5] [e5 ~ ~ ~]>").s("glockenspiel").gain(.2)
const end = note("[f3,a3,c4,f4]").s("gm_epiano1").gain(.36).room(.5)

arrange(
  [8, stack(drums, keys, bass, hook)],   // the intro
  [1, stack(end)],                       // the last chord
)
`,
    },
  },
  {
    own: {
      id: 'made-podcast-bed',
      emoji: '☕',
      name: 'A bed to talk over',
      sound: '88 BPM, soft keys, out of the way',
      clipFrom: 2,
      code: `setcpm(22) // 88 BPM, A minor, a bed under two voices

const keys = note("<[a2,c3,e3,g3] [d3,f3,a3,c4] [g2,b2,d3,f3] [c3,e3,g3,b3]>").s("gm_epiano1").lpf(1800).gain(.26)
const bass = note("<a1 d2 g1 c2>").s("triangle").lpf(500).gain(.4)
const drums = s("bd ~ ~ ~ ~ bd ~ ~, ~ ~ rim ~, [~ hh]*4").gain(.26)

arrange(
  [2, stack(keys, bass)],          // hello and welcome
  [8, stack(keys, bass, drums)],   // the talk
)
`,
    },
  },
  {
    own: {
      id: 'made-podcast-news',
      emoji: '📰',
      name: 'News opener',
      sound: '120 BPM, strings, trumpet and a pulse',
      clipFrom: 0,
      code: `setcpm(30) // 120 BPM, D minor, a news-style opener

const pulse = note("d3*8").s("sawtooth").lpf(1200).decay(.08).sustain(0).gain(.18)
const drums = s("bd ~ ~ ~ bd ~ ~ ~, ~ ~ ~ ~ sd ~ ~ ~, <~ ~ ~ [lt lt mt ht]>").gain(.4)
const strings = note("<[d3,a3,d4] [bb2,f3,d4] [c3,g3,e4] [a2,e3,c#4]>").s("gm_string_ensemble_1").gain(.28)
const brass = note("<[d5 ~ ~ a4] [bb4 ~ ~ ~] [c5 ~ ~ g4] [a4 ~ c#5 ~]>").s("gm_trumpet").gain(.2)

arrange(
  [2, stack(pulse, drums)],                    // the countdown
  [6, stack(pulse, drums, strings, brass)],    // the headlines
)
`,
    },
  },
] as const satisfies readonly MadeSongRef[];
