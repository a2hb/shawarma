// A maqsum beat, and the same beat with an oud after one ask (made/arabic-music.ts). Its page was folded into
// another one (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

// Written for the Arabic page first. Maqsum on
// the recorded darbuka: dum tek - tek dum - tek - (eight steps). The before/after is real: the second track is the
// first after one ask, with an oud line in maqam Hijaz on D (D Eb F# G A Bb C) on top.
const beat = `const drums = s("darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~").gain(.5)
const riq = s("riq_jingle*8").gain("<.18 .14>")`;

const first = `setcpm(25) // 100 BPM, maqsum: dum tek - tek dum - tek -

${beat}
const ka = s("~ ~ darbuka_ka ~ ~ darbuka_ka ~ darbuka_ka").gain(.22)

arrange(
  [2, stack(drums)],              // the darbuka
  [8, stack(drums, riq, ka)],     // the riq comes in
)
`;

const withOud = `setcpm(25) // 100 BPM, maqsum, after "add an oud line in Hijaz on top"

${beat}
const ka = s("~ ~ darbuka_ka ~ ~ darbuka_ka ~ darbuka_ka").gain(.22)
// new: an oud in maqam Hijaz on D (D Eb F# G A Bb C), each note short
const oud = note("<[d3 eb3 f#3 g3] [a3 ~ g3 f#3] [g3 f#3 eb3 ~] [d3 ~ ~ ~]>").s("oud").clip(1).gain(.44)

arrange(
  [2, stack(drums)],                   // the darbuka
  [8, stack(drums, riq, ka, oud)],     // the riq comes in
)
`;

export const MAQSUM_SONGS = [
  { own: { id: 'made-maqsum-beat', emoji: '🪘', name: 'Maqsum', sound: '100 BPM, darbuka and riq', code: first, clipFrom: 0 } },
  { own: { id: 'made-maqsum-oud', emoji: '🪕', name: 'Maqsum with oud', sound: 'the same beat, with an oud in maqam Hijaz', ask: 'add an oud line in Hijaz on top', code: withOud, clipFrom: 2 } },
] as const satisfies readonly MadeSongRef[];
