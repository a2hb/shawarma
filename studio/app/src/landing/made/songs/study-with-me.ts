// Its page was folded into another one (shared/src/movedPages.ts). The ids stay: /open?example= links to them were
// sent.
import type { MadeSongRef } from '../types';

// The before/after is real: the second track is the first after one ask, with a light rain loop added under it.
const keys = `const keys = note("<[f3,a3,c4,e4] [d3,f3,a3,c4] [bb2,d3,f3,a3] [c3,e3,g3,bb3]>").s("gm_epiano1").lpf(1600).gain(.28)`;
const bass = `const bass = note("<f1 d2 bb1 c2>").s("triangle").lpf(400).gain(.42)`;
const drums = `const drums = s("bd ~ ~ ~ ~ ~ bd ~, ~ ~ ~ ~ sd ~ ~ ~, [~ hh]*4").lpf(3000).gain(.26)`;
const bells = `const bells = note("<[c5 ~ a4 ~] [~ f4 ~ ~] [d5 ~ c5 ~] [~ ~ g4 ~]>").s("kalimba").gain(.16).delay(.3)`;

const focus = `setcpm(18.5) // 74 BPM, F major, quiet enough to think

${keys}
${bass}
${drums}
${bells}

arrange(
  [2, stack(keys, bass)],                  // settle in
  [8, stack(keys, bass, drums, bells)],    // focus
)
`;

const rainy = `setcpm(18.5) // 74 BPM, F major, after "add light rain under it"

${keys}
${bass}
${drums}
${bells}
// new: a light rain loop under the music, as long as each part
const rain = s("rain_light").loop(1)

arrange(
  [2, stack(rain.slow(2).gain(.4), keys, bass)],                  // settle in
  [8, stack(rain.slow(8).gain(.4), keys, bass, drums, bells)],    // focus
)
`;

export const STUDY_SONGS = [
  { own: { id: 'made-study-focus', emoji: '📚', name: 'Focus', sound: '74 BPM, soft keys, kalimba and a slow beat', code: focus, clipFrom: 2 } },
  { own: { id: 'made-study-rain', emoji: '🌧️', name: 'Focus, with rain', sound: 'the same track, with light rain under it', ask: 'add light rain under it', code: rainy, clipFrom: 2 } },
] as const satisfies readonly MadeSongRef[];
