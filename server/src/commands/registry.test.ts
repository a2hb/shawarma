import { expect, test } from 'vitest';
import { BOARD_NOTE, boardRequest } from '../ai/prompt';
import { appAction, commandList, expandChat, parseCommand } from './registry';

test('the list: every command once, grouped, plan-gated ones marked only when the plan lacks them', () => {
  const all = commandList({ deepAllowed: true });
  expect(all.map((c) => c.name)).toEqual(['review', 'fix', 'vary', 'arrange', 'board', 'extend', 'style', 'sound', 'tidy', 'explain', 'ideas', 'deep', 'export', 'save', 'play', 'tempo']);
  expect(all.every((c) => c.hint && c.example.startsWith(`/${c.name}`))).toBe(true);
  expect(all.filter((c) => c.runs === 'app').map((c) => c.name)).toEqual(['export', 'save', 'play', 'tempo']);
  expect(all.some((c) => c.locked)).toBe(false);
  expect(commandList({ deepAllowed: false }).find((c) => c.name === 'deep')?.locked).toBe('Pro');
});

test('only a known name at the very start is a command', () => {
  expect(parseCommand('/review drop')?.args).toBe('drop');
  expect(parseCommand('  /REVIEW')?.def.name).toBe('review');
  expect(parseCommand('/reviewer')).toBeNull();
  expect(parseCommand('make it 1/4 slower')).toBeNull();
});

test('chat commands: the request the model gets, and its mode', () => {
  const review = expandChat('/review drop', { hasSelection: false });
  expect(review).toMatchObject({ name: 'review', noEdits: true });
  expect((review as { request: string }).request).toMatch(/"drop"[\s\S]*request_audio_analysis/);
  expect(expandChat('/fix 2', { hasSelection: false })).toMatchObject({ request: expect.stringMatching(/^Fix finding 2 from your last listen/) });
  expect(expandChat('/explain', { hasSelection: true })).toMatchObject({ noEdits: true, request: expect.stringMatching(/the selected code/) });
  expect(expandChat('/deep rewrite the bridge', { hasSelection: false })).toEqual({ name: 'deep', deep: true, request: 'rewrite the bridge' });
  expect(expandChat('/style', { hasSelection: false })).toEqual({ error: 'Add what you want after /style, e.g. /style lo-fi.' });
  expect(expandChat('/export', { hasSelection: false })).toBeNull();   // an app command is not sent to the chat
  expect(expandChat('add a clap', { hasSelection: false })).toBeNull();
});

test('app commands: the editor action, or what is wrong with the words', () => {
  expect(appAction('/export the drop small')).toEqual({ type: 'export', section: 'the drop', small: true });
  expect(appAction('/export')).toEqual({ type: 'export' });
  expect(appAction('/save before the rework')).toEqual({ type: 'save', message: 'before the rework' });
  expect(appAction('/play drop')).toEqual({ type: 'play', section: 'drop' });
  expect(appAction('/tempo 124 bpm')).toEqual({ type: 'tempo', bpm: 124 });
  expect(appAction('/tempo fast')).toEqual({ error: 'Give the tempo in BPM, e.g. /tempo 124.' });
  expect(appAction('/review')).toEqual({ error: 'That is not an app command.' });
});

test("the list's help and groups come from the server catalogue, in the request's language", () => {
  const all = commandList({ deepAllowed: true });
  expect(all.find((c) => c.name === 'review')).toMatchObject({ group: 'Listen and fix', hint: 'Listen to the track and say what to fix' });
  // the English catalogue and the definitions say the same words
  for (const c of all) expect(c.hint, c.name).toBe(parseCommand(`/${c.name}`)!.def.hint);
  expect(all.map((c) => c.hint).join(' ')).not.toMatch(/\bsongs?\b/i);
  const ar = commandList({ deepAllowed: true, lang: 'ar' });
  expect(ar.map((c) => c.name)).toEqual(all.map((c) => c.name));
  expect(ar.every((c) => c.hint && c.group)).toBe(true);
});

test('Arabic-Indic digits work like 0-9 (the Arabic iPhone keyboard types them)', () => {
  expect(appAction('/tempo ١٢٤')).toEqual({ type: 'tempo', bpm: 124 });
  expect(appAction('/tempo ۱۲۰')).toEqual({ type: 'tempo', bpm: 120 });   // the Persian/Urdu forms
  expect(appAction('/tempo ٩٧٫٥')).toEqual({ type: 'tempo', bpm: 97.5 });  // the Arabic decimal sign
  const fix = expandChat('/fix ٢', { hasSelection: false });
  expect(fix && 'request' in fix ? fix.request : '').toMatch(/^Fix finding 2 from your last listen/);
});

test('/board: the scenes typed after it become one request with the scene-board note', () => {
  const r = expandChat('/board tavern, travel, fight', { hasSelection: false }) as { request: string; noEdits?: boolean };
  expect(r.request).toMatch(/^Make this track a set of looping scenes for a game table: tavern, travel, fight\n\nSCENE BOARD/);
  expect(r.request).toBe(boardRequest('tavern, travel, fight'));
  expect(r.noEdits).toBeUndefined();
  expect((expandChat('/board', { hasSelection: false }) as { request: string }).request).toMatch(/Tavern, Travel, Fight, Boss, Rest/);
  expect(BOARD_NOTE).toMatch(/\/\/ scene: Name - /);
  expect(BOARD_NOTE).not.toMatch(/\bsongs?\b/i);
});
