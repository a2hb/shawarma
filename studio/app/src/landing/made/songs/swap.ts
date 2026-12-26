// One tune and two swaps of an instrument: made/music-with-stems.ts and the home page (landing/homeCode.ts) play
// them. Its page was folded into another one (shared/src/movedPages.ts). The ids stay: /open?example= links to them
// were sent.
import type { MadeSongRef } from '../types';

// change one instrument and keep the rest. The before/after
// pairs are real: each track is the one before it with one line changed (the melody's sound, then the chords' sound).
const drums = `const drums = s("bd ~ ~ bd ~ ~ sd ~, [~ hh]*4").gain(.32)`;
const bass = `const bass = note("<d2 g1 a1 d2>").s("gm_acoustic_bass").struct("x ~ ~ x ~ ~ x ~").gain(.4)`;
const keys = `const keys = note("<[d3,f3,a3] [g2,bb2,d3] [a2,c#3,e3] [d3,f3,a3]>").s("gm_epiano1").struct("~ x ~ x ~ x ~ x").gain(.26)`;
const strings = `const keys = note("<[d3,f3,a3] [g2,bb2,d3] [a2,c#3,e3] [d3,f3,a3]>").s("gm_string_ensemble_1").attack(.2).gain(.24)`;
const TUNE = '<[d3 e3 f3 a3] [g3 f3 e3 d3] [c#3 e3 a3 g3] [f3 e3 d3 ~]>';

const piano = `setcpm(24) // 96 BPM, D minor

${drums}
${bass}
${keys}
const melody = note("${TUNE}").s("piano").gain(.36)

arrange(
  [2, stack(keys, bass)],                    // the intro
  [8, stack(drums, bass, keys, melody)],     // the tune
)
`;

const oud = `setcpm(24) // 96 BPM, D minor, after "play the melody on an oud, keep the rest"

${drums}
${bass}
${keys}
// only this line changed: the same notes, on an oud (each note stops at its length)
const melody = note("${TUNE}").s("oud").clip(1).gain(.44)

arrange(
  [2, stack(keys, bass)],                    // the intro
  [8, stack(drums, bass, keys, melody)],     // the tune
)
`;

const bowed = `setcpm(24) // 96 BPM, D minor, after "now put the chords on strings"

${drums}
${bass}
// only this line changed: the same chords, held on strings
${strings}
const melody = note("${TUNE}").s("oud").clip(1).gain(.44)

arrange(
  [2, stack(keys, bass)],                    // the intro
  [8, stack(drums, bass, keys, melody)],     // the tune
)
`;

export const SWAP_SONGS = [
  { own: { id: 'made-swap-piano', emoji: '🎹', name: 'On piano', sound: '96 BPM, D minor, a piano tune over keys', code: piano, clipFrom: 2 } },
  { own: { id: 'made-swap-oud', emoji: '🪕', name: 'On oud', sound: 'the same tune, now on an oud', ask: 'play the melody on an oud, keep the rest', code: oud, clipFrom: 2 } },
  { own: { id: 'made-swap-strings', emoji: '🎻', name: 'Chords on strings', sound: 'the oud tune, over held strings', ask: 'now put the chords on strings', code: bowed, clipFrom: 2 } },
] as const satisfies readonly MadeSongRef[];
