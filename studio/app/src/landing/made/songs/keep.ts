// A loop, and the same loop as a full track with an ending after one ask. Its page was folded into another one
// (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

const drums = `const drums = s("bd ~ ~ bd ~ ~ sd ~, [~ hh]*4, ~ ~ ~ ~ ~ ~ ~ oh").gain(.36)`;
const keys = `const keys = note("<[d3,f3,a3,c4] [bb2,d3,f3,a3] [f2,a2,c3,e3] [c3,e3,g3,bb3]>")
  .s("gm_epiano1").struct("x ~ ~ x ~ x ~ ~").gain(.3).room(.3)`;
const bass = `const bass = note("<d2 bb1 f1 c2>").s("gm_electric_bass_finger").struct("x ~ x ~ ~ x ~ ~").gain(.42)`;
const lead = `const lead = note("<[a4 ~ c5 d5] [f5 ~ d5 ~] [c5 ~ a4 c5] [g4 ~ ~ ~]>").s("vibraphone").gain(.22).delay(.2)`;

const first = `setcpm(23) // 92 BPM, D minor, a loop for a video

${drums}
${keys}
${bass}
${lead}

arrange(
  [2, stack(keys, bass)],                 // the intro
  [8, stack(drums, keys, bass, lead)],    // the loop
)
`;

const full = `setcpm(23) // 92 BPM, D minor, after "make it a full track with an ending, ready to download"

${drums}
${keys}
${bass}
${lead}
// new: a quiet middle and a last chord, so the file ends instead of stopping
const pad = note("<[d3,a3] [bb2,f3] [f2,c3] [c3,g3]>").s("gm_pad_warm").attack(.4).gain(.2)
const end = note("[d3,f3,a3,d4]").s("gm_epiano1").gain(.34).room(.5)

arrange(
  [2, stack(keys, bass)],                      // the intro
  [8, stack(drums, keys, bass, lead)],         // the loop
  [4, stack(keys, pad)],                       // the quiet middle
  [8, stack(drums, keys, bass, lead, pad)],    // the loop again
  [1, end],                                    // the last chord
)
`;

export const KEEP_SONGS = [
  { own: { id: 'made-keep-loop', emoji: '🎹', name: 'A loop for a video', sound: '92 BPM, keys, bass and a vibraphone line', code: first, clipFrom: 2 } },
  { own: { id: 'made-keep-full', emoji: '💾', name: 'A full track with an ending', sound: 'the same loop, with a quiet middle and a last chord', ask: 'make it a full track with an ending, ready to download', code: full, clipFrom: 10 } },
] as const satisfies readonly MadeSongRef[];
