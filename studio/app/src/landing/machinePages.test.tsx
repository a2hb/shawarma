// The site links to the machines' pages only when they exist (machinePages.ts): nothing in the prerendered page, then
// what the server says.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test } from 'vitest';
import { fetchMachinePages, resetMachinePages } from './machinePages';
import { WhatYouCanMake } from './WhatYouCanMake';

afterEach(resetMachinePages);
const answer = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

test('the prerendered "What you can make" page marks its two machine links, for the server to take out while absent', () => {
  const html = renderToStaticMarkup(<WhatYouCanMake />);
  expect(html).toMatch(/<p class="ld-list-daily" data-machine="daily"><a href="\/daily">/);
  expect(html).toMatch(/<p class="ld-list-daily" data-machine="library"><a href="\/library">/);
});

test('the server\'s answer, asked once; anything else (an error, a bad answer) links nothing', async () => {
  expect(await fetchMachinePages(answer({ daily: true, library: false }))).toEqual({ daily: true, library: false });
  expect(await fetchMachinePages(answer({ daily: false, library: true }))).toEqual({ daily: true, library: false });   // kept
  resetMachinePages();
  expect(await fetchMachinePages(answer({ error: 'x' }, false))).toEqual({ daily: false, library: false });
  resetMachinePages();
  expect(await fetchMachinePages((async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toEqual({ daily: false, library: false });
  resetMachinePages();
  expect(await fetchMachinePages(answer({ daily: 'yes', library: 1 }))).toEqual({ daily: false, library: false });
});
