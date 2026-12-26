// Short tracks for TikTok (made/video-background-music.ts). Its page was folded into another one
// (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

export const TIKTOK_SONGS = [
  {
    own: {
      id: 'made-tiktok-hook',
      emoji: '📱',
      name: 'Hook in one second',
      sound: '128 BPM, a bright synth hook and a drop',
      clipFrom: 0,
      code: `setcpm(32) // 128 BPM, E minor, the hook comes first

const hook = note("<[e5 ~ b4 e5] [g5 ~ f#5 ~] [e5 ~ b4 d5] [~ b4 ~ ~]>").s("square").lpf(2400).decay(.12).sustain(.2).gain(.16)
const drums = s("bd*4, ~ cp ~ cp, [~ hh]*4").gain(.4)
const bass = note("<[e1 e2]*4 [c1 c2]*4 [g1 g2]*4 [d1 d2]*4>").s("sawtooth").lpf(700).decay(.12).sustain(0).gain(.22)
const chords = note("<[e3,g3,b3] [c3,e3,g3] [g3,b3,d4] [d3,f#3,a3]>").s("supersaw").lpf(1600).gain(.12)

arrange(
  [2, stack(hook, chords)],                // the first second
  [6, stack(hook, drums, bass, chords)],   // the drop
)
`,
    },
  },
  {
    own: {
      id: 'made-tiktok-loop',
      emoji: '🔁',
      name: 'Endless loop',
      sound: '96 BPM, marimba and a soft beat that loops',
      clipFrom: 0,
      code: `setcpm(24) // 96 BPM, C major, a loop with no seam

const marimba = note("<[c4 e4 g4 e4] [a3 c4 e4 c4] [f3 a3 c4 a3] [g3 b3 d4 b3]>*2").s("marimba").gain(.3)
const bass = note("<c2 a1 f1 g1>").s("gm_acoustic_bass").gain(.4)
const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ ~ ~ ~ cp ~ ~ ~, sh*8").gain(.3)

arrange(
  [8, stack(marimba, bass, drums)],   // round and round
)
`,
    },
  },
  {
    own: {
      id: 'made-tiktok-reveal',
      emoji: '✨',
      name: 'Before and after',
      sound: '100 BPM, a quiet build, then the big moment',
      clipFrom: 0,
      code: `setcpm(25) // 100 BPM, A minor, a build and a reveal

const pad = note("<[a2,c3,e3] [f2,a2,c3] [c3,e3,g3] [g2,b2,d3]>").s("gm_pad_warm").attack(.4).gain(.24)
const tick = s("hh*8").gain(.18)
const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ ~ ~ ~ sd ~ ~ ~, [~ oh]*4").gain(.4)
const lead = note("<[a4 c5 e5 a5] [f5 e5 c5 ~] [g5 e5 c5 e5] [d5 b4 g4 ~]>").s("gm_lead_2_sawtooth").lpf(2200).gain(.14)

arrange(
  [2, stack(pad, tick)],                // the before
  [6, stack(pad, drums, lead)],         // the after
)
`,
    },
  },
] as const satisfies readonly MadeSongRef[];
