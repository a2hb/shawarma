// The Halloween party track (made/horror-music.ts). It had a guide of its own under /learn
// (shared/src/movedPages.ts); its id, recording and length stay from then.
import type { MadeSongRef } from '../types';

export const HALLOWEEN_SONGS = [
  {
    own: {
      id: 'halloween-party',
      clip: 'usecase-halloween-party',
      seconds: 28,
      emoji: '🎃',
      name: 'Haunted house party',
      sound: '118 BPM in D minor: a creeping organ, a ghostly whistle, church bells',
      clipFrom: 4,
      code: `setcpm(29.5) // 118 BPM, D minor

const wind = s("white").lpf(sine.range(300, 900).slow(8)).gain(.05).room(.6)
const bells = note("<d5 ~ ~ ~ a4 ~ ~ ~>").s("triangle")
  .decay(1.2).sustain(0).gain(.3).room(.9).delay(.35)
const drums = s("bd*4, [~ cp]*2, [~ hh]*4").gain(.36)
const bass = note("<[d2 d3]*4 [bb1 bb2]*4 [g1 g2]*4 [a1 a2]*4>")
  .s("sawtooth").lpf(600).decay(.15).sustain(0).gain(.22)
// the creeping organ: minor arpeggios, the last one with the C sharp that pulls back to D
const organ = note("<[d4 f4 a4 f4]*2 [bb3 d4 f4 d4]*2 [g3 bb3 d4 bb3]*2 [a3 c#4 e4 c#4]*2>")
  .s("square").lpf(1800).decay(.12).sustain(.1).gain(.13).room(.4)
const ghost = note("<a5 ~ [g#5 a5] ~ f5 ~ [e5 f5] ~>").s("sine")
  .attack(.3).release(1).gain(.16).delay(.5).room(.8)

arrange(
  [4, stack(wind, bells)],                        // the door creaks open
  [8, stack(drums, bass, organ, bells)],          // the party starts
  [4, stack(wind, bass, ghost)],                  // lights off
  [8, stack(drums, bass, organ, ghost, bells)],   // everyone dances
)
`,
    },
  },
] as const satisfies readonly MadeSongRef[];
