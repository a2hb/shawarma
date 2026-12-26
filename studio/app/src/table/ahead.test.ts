import { expect, test } from 'vitest';
import { createAhead } from './ahead';

const board = ['a', 'b', 'c', 'd'].map((code) => ({ code }));
const turns = () => new Promise((r) => setTimeout(r));

test('once a scene plays, the others load one at a time, the next on the board first, and each only once', async () => {
  const asked: string[] = []; let go: (() => void)[] = [];
  const ahead = createAhead((s: { code: string }) => { asked.push(s.code); return new Promise<boolean>((r) => go.push(() => r(true))); });
  void ahead(board, board[1]);
  await turns(); expect(asked, 'one at a time').toEqual(['c']);
  for (let i = 0; i < 4; i++) { go.forEach((f) => f()); go = []; await turns(); }
  expect(asked).toEqual(['c', 'd', 'a']);
  await ahead(board, board[2]);
  expect(asked, 'all are here, the one that played first too').toEqual(['c', 'd', 'a']);
});

test('a tap on another scene moves the order; a load that failed is asked again later', async () => {
  const asked: string[] = []; let ok = false;
  const ahead = createAhead(async (s: { code: string }) => { asked.push(s.code); return ok; });
  void ahead(board, board[0]);          // overtaken at once
  await ahead(board, board[2]);
  expect(asked).toEqual(['b', 'd', 'b']);   // ('a' played, so it is here)
  ok = true; asked.length = 0;
  await ahead(board, board[2]);
  await ahead(board, board[2]);
  expect(asked).toEqual(['d', 'b']);
});
