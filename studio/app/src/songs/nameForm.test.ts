// The name form's one action is handed the name call and nothing else; here it is run against a stand-in of the
// whole share API where every other call fails.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { saveNameOnly } from './nameForm';

const here = path.dirname(fileURLToPath(import.meta.url));

test('the name form saves the name and calls nothing else: no share, no update, no stop', async () => {
  const called: string[] = [];
  const api = new Proxy({ saveNickname: async (name: string) => { called.push(`saveNickname:${name}`); return { nickname: name.trim() }; } }, {
    get(target, key: string) {
      if (key in target) return target[key as keyof typeof target];
      return () => { called.push(key); throw new Error(`the name form called ${key}`); };
    },
  });
  expect(await saveNameOnly('  Night Owl ', api)).toBe('Night Owl');
  expect(called).toEqual(['saveNickname:  Night Owl ']);
});

test('the Share box and the share line reach the name only through that action; their name forms hold no share call', () => {
  const dialog = fs.readFileSync(path.join(here, 'ShareDialog.tsx'), 'utf8');
  const form = /const pickNickname = \(\) => act\(async \(\) => \{([\s\S]*?)\}\);/.exec(dialog)?.[1] ?? '';
  expect(form).toContain('saveNameOnly(');
  expect(form).not.toMatch(/shareNow|shareSong|doShare|stopSharing|setRemix/);
  // nothing in the box saves a name any other way
  expect(dialog).not.toMatch(/\bsaveNickname\(/);
  expect(fs.readFileSync(path.join(here, 'nameForm.ts'), 'utf8')).not.toMatch(/shareNow|shareSong|projectShare|\/share/);
});
