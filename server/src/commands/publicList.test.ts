// /learn carries the list of chat commands in the page itself (studio/app/src/seo/commands.json), so it is there without scripts and
// for a search engine. This keeps the file equal to what GET /api/commands answers a signed-out visitor.
// After a change to the commands: UPDATE_COMMANDS=1 pnpm vitest run src/commands/publicList.test.ts
import fs from 'node:fs';
import { expect, test } from 'vitest';
import { commandList } from './registry';

const FILE = new URL('../../../studio/app/src/seo/commands.json', import.meta.url);

test('the commands written into the public page are the commands the chat offers, in both languages', () => {
  const now = { en: commandList({ deepAllowed: false, lang: 'en' }), ar: commandList({ deepAllowed: false, lang: 'ar' }) };
  if (process.env.UPDATE_COMMANDS) fs.writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`);
  expect(JSON.parse(fs.readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(now)));
});
