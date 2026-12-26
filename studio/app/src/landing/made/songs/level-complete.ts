// A level-complete jingle with its results loop, and a shorter one after one ask (made/game-music.ts plays them).
// Its page was folded into another one (shared/src/movedPages.ts). The ids stay: /open?example= links to them were
// sent.
import type { MadeSongRef } from '../types';

// a level-complete jingle and the results screen after
// it. The before/after is real: the second track is the first after one ask (a shorter, brighter jingle), with the
// results loop left as it was.
const results = `const results = note("<[c4,e4,g4] [a3,c4,e4] [f3,a3,c4] [g3,b3,d4]>").s("marimba").struct("x ~ x ~ x ~ x ~").gain(.3)
const bass = note("<c2 a1 f1 g1>").s("triangle").gain(.4)
const drums = s("bd ~ sd ~, [~ hh]*4").gain(.24)`;

const win = `setcpm(32.5) // 130 BPM, C major, a level-complete jingle, then the results screen

const fanfare = note("[c5 e5 g5 c6] [~ g5 c6 ~]").s("square").decay(.15).sustain(.3).gain(.12)
const hit = note("[c3,g3,c4,e4] ~").s("gm_brass_section").gain(.3)
const roll = s("[sd sd sd sd] [cr ~ ~ ~]").gain(.34)
${results}

arrange(
  [2, stack(fanfare, hit, roll)],          // level complete
  [8, stack(results, bass, drums)],        // the results screen
)
`;

const shorter = `setcpm(32.5) // 130 BPM, C major, after "make the jingle shorter and brighter"

// shorter and brighter: one bar, an octave up, with a bell on top
const fanfare = note("[c6 e6 g6 c7]").s("square").decay(.12).sustain(.2).gain(.1)
const bell = note("[~ ~ ~ c6]").s("glockenspiel").gain(.3)
const roll = s("[sd sd cr ~]").gain(.34)
${results}

arrange(
  [1, stack(fanfare, bell, roll)],         // level complete
  [8, stack(results, bass, drums)],        // the results screen
)
`;

export const WIN_SONGS = [
  { own: { id: 'made-win-jingle', emoji: '🏆', name: 'Level complete', sound: '130 BPM, a square fanfare, then a marimba loop', code: win, clipFrom: 0 } },
  { own: { id: 'made-win-short', emoji: '⭐', name: 'Shorter and brighter', sound: 'one bar, an octave up, with a bell', ask: 'make the jingle shorter and brighter', code: shorter, clipFrom: 0 } },
] as const satisfies readonly MadeSongRef[];
