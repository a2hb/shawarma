// The fake AI's scene board (e2e and local runs with SHAWARMA_FAKE_AI): what a board request writes, in the shape
// ai/prompt.ts BOARD_NOTE asks for. One bar a second, so a switch at the next bar line is quick to test; each scene
// has a synth of its own (triangle, sine, sawtooth, square) so a test can tell which scene sounds; only sounds every
// build has (the plain drum kit and synths).
import type { ScriptedTurn } from './fake';

export const FAKE_BOARD_CODE = `setcpm(60)

const tavernDrums = s("bd ~ sd ~")
const tavern = stack(tavernDrums, note("c3 e3 g3 e3").s("triangle").gain(.4))
const travelDrums = s("hh*4")
const travel = stack(travelDrums, note("d4 f4 a4 f4").s("sine").gain(.4))
const fightDrums = s("bd*4, hh*8")
const fight = stack(fightDrums, note("e2 e2 g2 e2").s("sawtooth").gain(.25))
const bossDrums = s("bd bd sd bd")
const boss = stack(bossDrums, note("c2 c2 eb2 c2").s("square").gain(.2))
const rest = note("g3 ~ b3 ~").s("sine").gain(.3)

arrange(
  [4, tavern],   // scene: Tavern - warm, slow
  [4, travel],   // scene: Travel - light, walking
  [4, fight],    // scene: Fight - fast drums
  [4, boss],     // scene: Boss - dark, heavy
  [4, rest],     // scene: Rest - soft, quiet
)
`;

/** The code a turn was given (the agent's "CURRENT CODE:" block), or null. */
export function turnCode(turn: string): string | null {
  const m = /CURRENT CODE:\n([\s\S]*?)\n\n(?:SELECTED RANGE|LATEST CHECK REPORT:|REQUEST:)/.exec(turn);
  return m ? m[1] : null;
}

/**
 * The script for a turn that carries the scene-board note: a track with no scenes becomes the set (its whole code is
 * replaced in one edit, then checked); on a set, a request that names Boss changes only Boss. Null: no board script
 * (the usual scripts answer).
 */
export function fakeBoardScript(turn: string, request: string): ScriptedTurn[] | null {
  if (!turn.includes('SCENE BOARD')) return null;
  const code = turnCode(turn);
  if (code === null) return null;
  if (!/\/\/\s*scene:/i.test(code)) {
    return [
      { tools: [{ name: 'propose_edit', input: { from: 0, to: code.length, replace: FAKE_BOARD_CODE, reason: 'five scenes that loop' } }, { name: 'check_code', input: {} }] },
      { text: 'Five scenes in one sound world. Each one loops until you switch.' },
    ];
  }
  if (/boss/i.test(request)) {
    return [
      { tools: [{ name: 'propose_edit', input: { find: 'note("c2 c2 eb2 c2").s("square")', replace: 'note("c1 c1 eb1 c1").s("square").lpf(400)', reason: 'a darker Boss' } }, { name: 'check_code', input: {} }] },
      { text: 'Boss is darker now. The other scenes are as they were.' },
    ];
  }
  return null;
}
