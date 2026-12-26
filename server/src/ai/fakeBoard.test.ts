import { expect, test } from 'vitest';
import { findScenes } from '@shawarma/shared';
import { FAKE_BOARD_CODE, fakeBoardScript, turnCode } from './fakeBoard';
import { BOARD_NOTE } from './prompt';

const turn = (code: string, request: string, note = true) => `${note ? `${BOARD_NOTE}\n\n` : ''}CURRENT CODE:\n${code}\n\nREQUEST:\n${request}`;

test('the fake board is a set the app reads: five scenes, in the shape the note asks for', () => {
  expect(findScenes(FAKE_BOARD_CODE).map((s) => `${s.name}|${s.hint}|${s.startCycle}|${s.cycles}`)).toEqual([
    'Tavern|warm, slow|0|4', 'Travel|light, walking|4|4', 'Fight|fast drums|8|4', 'Boss|dark, heavy|12|4', 'Rest|soft, quiet|16|4',
  ]);
});

test('a board script only for a turn with the note: the set from any track; Boss alone on a set', () => {
  expect(turnCode(turn('s("bd sd")\n', 'x'))).toBe('s("bd sd")\n');
  expect(fakeBoardScript(turn('s("bd")', 'tavern, fight', false), 'tavern, fight')).toBeNull();
  const made = fakeBoardScript(turn('s("bd")', 'tavern, fight'), 'tavern, fight')!;
  expect(made[0].tools![0].input).toMatchObject({ from: 0, to: 7, replace: FAKE_BOARD_CODE });
  const boss = fakeBoardScript(turn(FAKE_BOARD_CODE, 'In the scene "Boss": darker'), 'In the scene "Boss": darker')!;
  const edit = boss[0].tools![0].input as { find: string; replace: string };
  expect(FAKE_BOARD_CODE.split(edit.find)).toHaveLength(2);
  const after = FAKE_BOARD_CODE.replace(edit.find, edit.replace);
  expect(findScenes(after).map((s) => s.name)).toEqual(['Tavern', 'Travel', 'Fight', 'Boss', 'Rest']);
  expect(fakeBoardScript(turn(FAKE_BOARD_CODE, 'add a clap'), 'add a clap')).toBeNull();
});
