import { expect, test } from 'vitest';
import { fittedSeconds, type NoteRow } from '@shawarma/shared';
import { ExactLengthError, exactCode } from './exact';

const CODE = 'setcpm(30)\nconst a = note("c2").s("sawtooth")\narrange(\n  [4, a],  // one\n  [4, a],  // two\n)\n';
const rows: NoteRow[] = Array.from({ length: 8 }, (_, i) => [i, i + 1, 36, 'sawtooth', 1]);
const ask = (sections: { label: string; cycles: number }[] | null) => ({
  inspect: async () => ({ ok: true, map: sections && { cps: 0.5, totalCycles: 8, sections } }) as never,
  queryNotes: async () => ({ cps: 0.5, notes: rows, clipped: false }) as never,
});

test('a track is made to the length with the check service\'s notes', async () => {
  const code = await exactCode(CODE, 30, 'u', ask([{ label: 'one', cycles: 4 }, { label: 'two', cycles: 4 }]));
  expect(fittedSeconds(code)).toBe(30);
  expect(code).toMatch(/note\("\[36\]@50 ~@50"\)/);
  expect(code).toContain('// the end');
});

test('a track with no sections too; one whose sections are hidden says what to do', async () => {
  expect(await exactCode('setcpm(30)\nnote("c2").s("sawtooth")', 15, 'u', ask(null))).toContain('theEnd]');
  await expect(exactCode(CODE.replace('arrange(', 'arrange(...x, '), 15, 'u', ask([{ label: 'one', cycles: 4 }]))).rejects.toThrow(ExactLengthError);
});
