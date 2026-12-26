// Tracks as an agent makes them, through the MCP server. Its page was folded into another one
// (shared/src/movedPages.ts). The ids stay: /open?example= links to them were sent.
import type { MadeSongRef } from '../types';

export const AGENT_SONGS = [
  {
    own: {
      id: 'made-mcp-boss',
      emoji: '🤖',
      name: 'Boss Hall',
      sound: '140 BPM, low strings and war drums, from make_song',
      clipFrom: 0,
      code: `setcpm(35) // 140 BPM, C minor, make_song("boss fight, game background")

const strings = note("<[c3,g3,eb4] [ab2,eb3,c4] [bb2,f3,d4] [g2,d3,b3]>").s("gm_string_ensemble_1").gain(.3)
const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ ~ ~ ~ sd ~ ~ ~, ~ ~ ~ ~ ~ ~ [lt lt] [mt ht]").gain(.44)
const bass = note("<[c2 c2 ~ c2] [ab1 ab1 ~ ab1] [bb1 bb1 ~ bb1] [g1 g1 ~ b1]>").s("sawtooth").lpf(500).gain(.28)
const brass = note("<[c5 ~ ~ g4] [ab4 ~ ~ ~] [bb4 ~ d5 ~] [b4 ~ ~ ~]>").s("gm_trumpet").gain(.18)

arrange(
  [2, stack(strings, bass)],                 // the doors open
  [8, stack(strings, drums, bass, brass)],   // the fight
)
`,
    },
  },
  {
    own: {
      id: 'made-mcp-written',
      emoji: '⌨️',
      name: 'Written by the agent',
      sound: '100 BPM, plucks and a beat, from write_song on Free',
      clipFrom: 0,
      code: `setcpm(25) // 100 BPM, A minor, an agent wrote this code itself (write_song)

const pluck = note("<[a3 c4 e4 c4]*2 [f3 a3 c4 a3]*2 [c4 e4 g4 e4]*2 [g3 b3 d4 b3]*2>").s("triangle").decay(.15).sustain(0).gain(.26).delay(.2)
const bass = note("<a1 f1 c2 g1>").s("gm_synth_bass_1").gain(.36)
const drums = s("bd ~ ~ bd ~ ~ bd ~, ~ cp ~ cp, [~ hh]*4").gain(.32)

arrange(
  [8, stack(pluck, bass, drums)],   // the loop
)
`,
    },
  },
] as const satisfies readonly MadeSongRef[];
