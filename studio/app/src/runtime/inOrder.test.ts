import { expect, test } from 'vitest';
import { inOrder } from './inOrder';

test("project sample loads run one after the other, in the order asked: the last asked is the one that stays", async () => {
  const done: string[] = [];
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const load = inOrder(async (name: string, ms: number) => { await wait(ms); done.push(name); return name; });
  const a = load('open track', 30);   // a fresh runtime document's 'ready' brings back the open track's sounds ...
  const b = load('album track', 1);   // ... and the album export then asks for the track it renders
  expect(await Promise.all([a, b])).toEqual(['open track', 'album track']);
  expect(done).toEqual(['open track', 'album track']);
});

test('a failed load does not stop the next one', async () => {
  const load = inOrder(async (fail: boolean) => { if (fail) throw new Error('gone'); return 'ok'; });
  await expect(load(true)).rejects.toThrow('gone');
  await expect(load(false)).resolves.toBe('ok');
});
