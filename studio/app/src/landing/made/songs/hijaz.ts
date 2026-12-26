// A melody in maqam Hijaz on a ney, and the same notes on an oud after one ask (made/arabic-music.ts). Its page was
// folded into another one (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

// Written for the Arabic page first: a melody in
// maqam Hijaz on D (D Eb F# G A Bb C), on the recorded ney. The before/after is real: the second track is the first
// after one ask, with the same notes on an oud and a darbuka under them.
const TUNE_NEY = '<[d5 eb5 f#5 ~] [g5 ~ f#5 eb5] [f#5 ~ g5 a5] [g5 f#5 eb5 d5]>';
const TUNE_OUD = '<[d3 eb3 f#3 ~] [g3 ~ f#3 eb3] [f#3 ~ g3 a3] [g3 f#3 eb3 d3]>';
const pad = `const drone = note("<[d3,a3] [d3,a3] [c3,g3] [d3,a3]>").s("gm_string_ensemble_1").attack(.5).gain(.16)`;

const ney = `setcpm(20) // 80 BPM, maqam Hijaz on D: D Eb F# G A Bb C

const melody = note("${TUNE_NEY}").s("ney").gain(.34).room(.4)
${pad}
const drum = s("framedrum ~ ~ ~ framedrum ~ ~ ~").gain(.26)

arrange(
  [2, stack(melody)],                 // the ney alone
  [8, stack(melody, drone, drum)],    // the strings come in
)
`;

const oud = `setcpm(20) // 80 BPM, maqam Hijaz on D, after "play it on an oud, with a darbuka"

// the same notes, two octaves down, on an oud (each note stops at its length)
const melody = note("${TUNE_OUD}").s("oud").clip(1).gain(.46)
${pad}
// the frame drum became a darbuka: dum and tek
const drum = s("darbuka_doum ~ darbuka_tek ~ darbuka_doum darbuka_tek ~ darbuka_tek").gain(.36)

arrange(
  [2, stack(melody)],                 // the ney alone
  [8, stack(melody, drone, drum)],    // the strings come in
)
`;

export const HIJAZ_SONGS = [
  { own: { id: 'made-hijaz-ney', emoji: '🎶', name: 'Hijaz on ney', sound: '80 BPM, a ney over held strings and a frame drum', code: ney, clipFrom: 0 } },
  { own: { id: 'made-hijaz-oud', emoji: '🪕', name: 'Hijaz on oud', sound: 'the same notes on an oud, with a darbuka', ask: 'play it on an oud, with a darbuka', code: oud, clipFrom: 0 } },
] as const satisfies readonly MadeSongRef[];
