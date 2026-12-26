// A khaleeji groove, and the same groove with an oud and a bass after one ask (made/arabic-music.ts). Its page was
// folded into another one (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

// Written for the Arabic page first: a Gulf
// (khaleeji) groove on the recorded darbuka with handclaps. The before/after is real: the second track is the first
// after one ask, with an oud and a bass added over the same beat.
const beat = `const drums = s("darbuka_doum ~ ~ darbuka_doum ~ ~ darbuka_tek ~, ~ ~ ~ ~ ~ darbuka_ka ~ darbuka_ka").gain(.5)
const claps = s("~ ~ cp ~ ~ cp ~ cp").room(.3).gain(.32)
const riq = s("riq_jingle*8").gain(.14)`;

const first = `setcpm(24) // 96 BPM, a khaleeji groove: darbuka and handclaps

${beat}

arrange(
  [2, stack(drums, claps)],          // the claps
  [8, stack(drums, claps, riq)],     // the groove
)
`;

const withOud = `setcpm(24) // 96 BPM, a khaleeji groove, after "add an oud and a bass"

${beat}
// new: an oud in maqam Hijaz on D, and a bass on the dum
const oud = note("<[d3 ~ f#3 g3] [a3 g3 f#3 ~] [g3 ~ f#3 eb3] [d3 ~ ~ ~]>").s("oud").clip(1).gain(.44)
const bass = note("<d2 d2 c2 d2>").s("gm_electric_bass_finger").struct("x ~ ~ x ~ ~ ~ ~").gain(.4)

arrange(
  [2, stack(drums, claps)],                     // the claps
  [8, stack(drums, claps, riq, oud, bass)],     // the groove
)
`;

export const KHALEEJI_SONGS = [
  { own: { id: 'made-khaleeji-beat', emoji: '👏', name: 'Khaleeji groove', sound: '96 BPM, darbuka, handclaps and riq', code: first, clipFrom: 0 } },
  { own: { id: 'made-khaleeji-oud', emoji: '🪕', name: 'With oud and bass', sound: 'the same groove, with an oud and a bass', ask: 'add an oud and a bass', code: withOud, clipFrom: 2 } },
] as const satisfies readonly MadeSongRef[];
