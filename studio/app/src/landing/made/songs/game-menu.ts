// A title screen loop, and the same loop for the pause screen after one ask (made/game-music.ts plays them). Its
// page was folded into another one (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

// menu music that loops. The before/after is real: the
// second track is the first after one ask, with only the drums and the lead taken out and a filter on the keys.
const harp = `const harp = note("<[d4 a4 d5 a4]*2 [bb3 f4 bb4 f4]*2 [f3 c4 f4 c4]*2 [c4 g4 c5 g4]*2>").s("harp").gain(.26)`;
const bass = `const bass = note("<d2 bb1 f1 c2>").s("gm_acoustic_bass").gain(.38)`;
const pad = `const pad = note("<[d3,a3,f4] [bb2,f3,d4] [f2,c3,a3] [c3,g3,e4]>").s("gm_pad_warm").attack(.4).gain(.2)`;

const menu = `setcpm(24) // 96 BPM, D minor, a title screen that loops

${harp}
${bass}
${pad}
const drums = s("bd ~ ~ ~ ~ ~ bd ~, ~ ~ rim ~, [~ hh]*4").gain(.24)
const lead = note("<[a5 ~ f5 ~] [d5 ~ ~ ~] [c5 ~ a4 c5] [e5 ~ ~ ~]>").s("gm_flute").gain(.2).room(.4)

// 8 bars and no ending: bar 8 leads back into bar 1, so the loop has no gap
arrange(
  [8, stack(harp, bass, pad, drums, lead)],   // the menu
)
`;

const pause = `setcpm(24) // 96 BPM, D minor, after "a quieter version for the pause screen"

${harp}
${bass}
${pad}
// the drums and the flute are out, and the harp is softer, so the game feels on hold

arrange(
  [8, stack(harp.lpf(1500).gain(.2), bass, pad)],   // paused
)
`;

export const MENU_SONGS = [
  { own: { id: 'made-menu-loop', emoji: '🎮', name: 'Title screen', sound: '96 BPM, harp, flute and soft drums', code: menu, clipFrom: 0 } },
  { own: { id: 'made-menu-pause', emoji: '⏸️', name: 'Pause screen', sound: 'the same loop, with no drums and no flute', ask: 'a quieter version for the pause screen', code: pause, clipFrom: 0 } },
] as const satisfies readonly MadeSongRef[];
