// The person never reads the language's name: it is in exactly one line of the assistant's prompt (for the
// model), and in no other prompt, tool or command text. replyClean.ts catches a slip in a reply.
import { expect, test } from 'vitest';
import { commandList, expandChat } from '../commands/registry';
import { PALETTE_SYSTEM } from '../projects/palette';
import { LANGUAGE_LINE, SEARCH_TOOL, SYSTEM_PROMPT, TOOLS, systemPromptFor } from './prompt';
import { ROUTER_SYSTEM } from './router';

const NAME = /strudel/i;

test('the system prompt names the language only in its one line for the model, and says never to say it', () => {
  expect(LANGUAGE_LINE).toMatch(NAME);
  expect(LANGUAGE_LINE).toMatch(/never say it to the person/);
  for (const p of [SYSTEM_PROMPT, systemPromptFor({ search: true }), systemPromptFor({ search: false })]) {
    expect(p.split(LANGUAGE_LINE)).toHaveLength(2);   // once
    expect(p.replace(LANGUAGE_LINE, '')).not.toMatch(NAME);
    expect(p).toMatch(/"the code" or "music code"/);
  }
});

test('no tool, router or sound-palette text names the language', () => {
  expect(JSON.stringify([...TOOLS, SEARCH_TOOL])).not.toMatch(NAME);
  expect(ROUTER_SYSTEM).not.toMatch(NAME);
  expect(PALETTE_SYSTEM).not.toMatch(NAME);
});

test('no slash command (its help, or the request it sends) names the language', () => {
  const list = commandList({ deepAllowed: true });
  expect(JSON.stringify(list)).not.toMatch(NAME);
  for (const c of list.filter((x) => x.runs === 'chat')) {
    for (const [args, hasSelection] of [['', false], ['', true], ['drums', false]] as const) {
      const r = expandChat(`/${c.name} ${args}`.trim(), { hasSelection });
      if (r && 'request' in r) expect(r.request, c.name).not.toMatch(NAME);
    }
  }
});
