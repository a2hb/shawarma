import { expect, test } from 'vitest';
import { importName } from './importName';

test('importName strips song extensions', () => {
  expect(importName('night drive.strudel.js')).toBe('night drive');
  expect(importName('beat.strudel')).toBe('beat');
  expect(importName('loop.js')).toBe('loop');
  expect(importName(undefined, new Date('2026-10-12T10:20:00Z'))).toBe('Imported 2026-10-12 10:20');
});
