// A track for a Ramadan video, and the same one with soft drums after one ask (made/video-background-music.ts). Its
// page was folded into another one (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

// music for a Ramadan video, on the recorded oud and ney.
// The before/after is real: the second track is the first after one ask, with a soft riq and darbuka added.
// Maqam Nahawand on D: D E F G A Bb C#.
const oud = `const oud = note("<[d3 ~ f3 e3] [d3 ~ ~ a2] [bb2 ~ a2 g2] [a2 ~ ~ ~]>").s("oud").clip(1).gain(.46)`;
const ney = `const ney = note("<[a4 ~ ~ ~] [bb4 ~ a4 ~] [g4 ~ f4 ~] [e4 ~ ~ ~]>").s("ney").gain(.3).room(.5)`;
const bass = `const bass = note("<d2 d2 g1 a1>").s("gm_acoustic_bass").gain(.32)`;

const night = `setcpm(18) // 72 BPM, maqam Nahawand on D, calm for an evening scene

${oud}
${ney}
${bass}

arrange(
  [2, stack(oud, bass)],          // the evening
  [8, stack(oud, ney, bass)],     // the lanterns
)
`;

const withDrums = `setcpm(18) // 72 BPM, maqam Nahawand on D, after "add a soft riq and darbuka"

${oud}
${ney}
${bass}
// new: a soft darbuka (low dum, high tek) and the riq's jingles
const drums = s("darbuka_doum ~ ~ darbuka_tek ~ ~ darbuka_tek ~, ~ riq_jingle ~ riq_jingle").gain(.3)

arrange(
  [2, stack(oud, bass)],                 // the evening
  [8, stack(oud, ney, bass, drums)],     // the lanterns
)
`;

export const RAMADAN_SONGS = [
  { own: { id: 'made-ramadan-night', emoji: '🌙', name: 'Lanterns', sound: '72 BPM, oud and ney in maqam Nahawand', code: night, clipFrom: 2 } },
  { own: { id: 'made-ramadan-drums', emoji: '🪘', name: 'Lanterns, with riq', sound: 'the same track, with a soft darbuka and riq', ask: 'add a soft riq and darbuka', code: withDrums, clipFrom: 2 } },
] as const satisfies readonly MadeSongRef[];
