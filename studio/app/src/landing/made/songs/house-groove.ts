// One house groove, then the same groove after two asks. Its page was folded into another one
// (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

// One house groove, then the same groove after two requests (made/suno-alternative.ts keeps it).
const bass = `const bass = note("<[f1 ~ f2 ~]*2 [db1 ~ db2 ~]*2 [ab1 ~ ab2 ~]*2 [eb1 ~ eb2 ~]*2>").s("gm_synth_bass_1").gain(.4)`;
const LOW = '[f3,ab3,c4,eb4] [db3,f3,ab3,c4] [ab2,c3,eb3,g3] [eb3,g3,bb3,db4]';
const HIGH = '[f4,ab4,c5,eb5] [db4,f4,ab4,c5] [ab3,c4,eb4,g4] [eb4,g4,bb4,db5]';
const keys = (up: boolean) => `const keys = note("<${up ? HIGH : LOW}>")
  .s("piano").struct("~ x ~ x ~ x ~ x")${up ? '.delay(.25)' : ''}.gain(.28)`;

const first = `setcpm(29.5) // 118 BPM, F minor

const drums = s("bd*4, ~ cp ~ cp, [~ hh]*4").gain(.38)
${bass}
${keys(false)}

arrange(
  [4, stack(drums, bass)],         // the groove
  [8, stack(drums, bass, keys)],   // the keys come in
)
`;

const brighter = `setcpm(29.5) // 118 BPM, F minor

// busier: sixteenth hi-hats and an open hat on the offbeat
const drums = s("bd*4, ~ cp ~ cp, hh*16, [~ oh]*4").gain(.38)
${bass}
// brighter: an octave up, with an echo
${keys(true)}

arrange(
  [4, stack(drums, bass)],         // the groove
  [8, stack(drums, bass, keys)],   // the keys come in
)
`;

const breakdown = `setcpm(29.5) // 118 BPM, F minor

const drums = s("bd*4, ~ cp ~ cp, hh*16, [~ oh]*4").gain(.38)
${bass}
${keys(true)}
// a new part: a pad for the breakdown
const pad = note("<[f3,c4] [db3,ab3] [ab2,eb3] [eb3,bb3]>").s("gm_pad_warm").attack(.5).gain(.22)

arrange(
  [4, stack(drums, bass)],               // the groove
  [4, stack(keys, pad)],                 // the breakdown
  [8, stack(drums, bass, keys, pad)],    // the drop
)
`;

export const GROOVE_SONGS = [
  { own: { id: 'made-udio-first', emoji: '🎹', name: 'The first version', sound: 'house, piano chords and a deep bass', code: first, clipFrom: 4 } },
  { own: { id: 'made-udio-brighter', emoji: '✨', name: 'Brighter and busier', sound: 'the same groove, keys up an octave', ask: 'brighter keys and busier hi-hats', code: brighter, clipFrom: 4 } },
  { own: { id: 'made-udio-breakdown', emoji: '🌊', name: 'With a breakdown', sound: 'a pad, and a break before the drop', ask: 'add a breakdown before the drop', code: breakdown, clipFrom: 4 } },
] as const satisfies readonly MadeSongRef[];
