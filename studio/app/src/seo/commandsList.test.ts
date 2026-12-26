import { expect, test } from 'vitest';
import type { SlashCommand } from '@shawarma/shared';
import { commandsHtml, installCommands } from './commandsList';

const list: SlashCommand[] = [
  { name: 'review', group: 'Listen and fix', hint: 'Listen to the song', example: '/review drop', runs: 'chat' },
  { name: 'deep', group: 'Mode', hint: 'Think <harder>', example: '/deep x', runs: 'chat', locked: 'Pro' },
  { name: 'tempo', group: 'App', hint: 'Set the tempo', example: '/tempo 124', runs: 'app' },
];

test('the server list becomes groups of commands, with plan tags and whether they use a reply; words are escaped', () => {
  const html = commandsHtml(list);
  expect([...html.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1])).toEqual(['Listen and fix', 'Mode', 'App']);
  expect(html).toContain('<code>/review</code>');
  expect(html).toContain('<span class="ld-command-tag">Pro</span>');
  expect(html).toContain('Think &lt;harder&gt;.');
  expect([...html.matchAll(/ld-command-cost">(.*?)</g)].map((m) => m[1])).toEqual(['Counts toward your changes in the chat.', 'Counts toward your changes in the chat.', 'Instant; doesn’t count as a change.']);
});

test('the page box is filled, or says plainly that the list could not be loaded', async () => {
  const box = { innerHTML: '', textContent: 'Loading', querySelector: () => null as unknown };
  const doc = { querySelector: () => box } as unknown as Document;
  await installCommands(doc, async () => new Response(JSON.stringify(list)));
  expect(box.innerHTML).toContain('/tempo');
  await installCommands(doc, async () => new Response('', { status: 500 }));
  expect(box.textContent).toMatch(/could not be loaded/);
  // the list the page came with stays when the server does not answer
  const kept = { innerHTML: 'as written', textContent: 'as written', querySelector: () => ({}) };
  await installCommands({ querySelector: () => kept } as unknown as Document, async () => new Response('', { status: 500 }));
  expect(kept.textContent).toBe('as written');
});
