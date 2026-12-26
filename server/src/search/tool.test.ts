import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import type { ChatEvent } from '@shawarma/shared';
import { runAgent } from '../ai/agent';
import { fakeClient } from '../ai/fake';
import { SEARCH_TOOL, SYSTEM_PROMPT, TOOLS } from '../ai/prompt';
import { parseArgs } from './commands';
import { score } from './eval';
import { fetchModel, type ModelSpec } from './models';
import { formatSearchResults, parseSearchInput } from './tool';
import type { SearchResult } from './types';
import { tempDir } from '../testing/tmp';

// a stand-in for the usage ledger: never over the cap, every turn free
const usage = { assertUnderCap: async () => {}, record: async () => 0, spentToday: async () => 0 } as any;
const code = 's("bd sd")';
const input = { code, selection: null, message: 'add a rolling hi-hat', history: [], deep: false, inspectReport: null };

const result: SearchResult = {
  kind: 'function', title: 'delay: Sets the level of the delay signal.', source: 'https://codeberg.org/uzu/strudel/... (AGPL-3.0, Strudel)', sourceRef: 'function:delay',
  content: 's("bd <sd cp>").delay("<0 .5>")', sounds: [], why: 'similar meaning (#1)', score: 0.03,
};

test('without deps.search the tool and its guidance are not offered', async () => {
  const client = fakeClient([{ text: 'ok' }]);
  await runAgent(input, { client, usage, requestAnalysis: vi.fn(), emit: () => {} });
  expect(client.calls[0].tools.map((t: any) => t.name)).toEqual(TOOLS.map((t) => t.name));
  expect(client.calls[0].system[0].text).toBe(SYSTEM_PROMPT);
});

test('with deps.search the model can search and sees the results', async () => {
  const events: ChatEvent[] = [];
  const search = vi.fn().mockResolvedValue([result]);
  const client = fakeClient([
    { tools: [{ name: 'search_examples', input: { query: 'rolling hi-hats', kinds: ['song', 'function'], sounds: ['hh'], limit: 3 } }] },
    { text: 'Found a pattern.' },
  ]);
  await runAgent(input, { client, usage, requestAnalysis: vi.fn(), emit: (e) => events.push(e), search });
  expect(client.calls[0].tools.map((t: any) => t.name)).toContain('search_examples');
  expect(client.calls[0].system[0].text).toContain('search_examples');
  expect(client.calls[0].system[0].text.startsWith(SYSTEM_PROMPT)).toBe(true);
  expect(search).toHaveBeenCalledWith({ query: 'rolling hi-hats', kinds: ['song', 'function'], sounds: ['hh'], limit: 3 });
  const toolResult = client.calls[1].messages.at(-1).content[0];
  expect(toolResult.is_error).toBeUndefined();
  expect(JSON.parse(toolResult.content)).toEqual([{ kind: 'function', title: 'delay: Sets the level of the delay signal.', source: result.source, content: result.content, sounds: result.sounds, why: result.why }]);
  expect(events).toContainEqual({ type: 'tool', name: 'search_examples', summary: '1 examples for "rolling hi-hats"' });
});

test('bad search input is a tool error the model can correct', async () => {
  const search = vi.fn();
  const client = fakeClient([
    { tools: [{ name: 'search_examples', input: { query: 'x', kinds: ['songs'] } }] },
    { text: 'ok' },
  ]);
  await runAgent(input, { client, usage, requestAnalysis: vi.fn(), emit: () => {}, search });
  const toolResult = client.calls[1].messages.at(-1).content[0];
  expect(toolResult).toMatchObject({ is_error: true, content: expect.stringMatching(/kinds must be a list of/) });
  expect(search).not.toHaveBeenCalled();
});

test('a search tool call without deps.search is an unknown tool', async () => {
  const client = fakeClient([{ tools: [{ name: 'search_examples', input: { query: 'x' } }] }, { text: 'ok' }]);
  await runAgent(input, { client, usage, requestAnalysis: vi.fn(), emit: () => {} });
  expect(client.calls[1].messages.at(-1).content[0]).toMatchObject({ is_error: true, content: 'unknown tool search_examples' });
});

test('input parsing and result text', () => {
  expect(parseSearchInput({ query: '  jux  ', limit: 40.7 })).toEqual({ query: 'jux', limit: 10 });
  expect(() => parseSearchInput({ query: '' })).toThrow(/non-empty query/);
  expect(() => parseSearchInput({ query: 'a', sounds: [1] })).toThrow(/sounds must be a list of strings/);
  expect(() => parseSearchInput({ query: 'a', limit: 0 })).toThrow(/limit must be/);
  expect(formatSearchResults([])).toMatch(/^No matching examples/);
  expect(SEARCH_TOOL.input_schema.required).toEqual(['query']);
});

test('eval scoring: recall@5 and MRR; command arguments', () => {
  const qs = [{ query: 'a', expect: ['x'] }, { query: 'b', expect: ['y', 'z'] }, { query: 'c', expect: ['w'] }];
  const s = score([['x'], ['q', 'q', 'q', 'q', 'q', 'z'], ['q']], qs);
  expect(s.ranks).toEqual([1, 6, null]);
  expect(s.recallAt5).toBeCloseTo(1 / 3);
  expect(s.mrr).toBeCloseTo((1 + 1 / 6) / 3);
  expect(parseArgs(['--strudel', '/x', '--verbose', '--models=jina-code'])).toEqual({ strudel: '/x', verbose: true, models: 'jina-code' });
  expect(() => parseArgs(['oops'])).toThrow(/unexpected argument/);
});

test('fetch-model installs only files whose SHA-256 matches the pin', async () => {
  const root = await tempDir('models-');
  const body = Buffer.from('{"model_type":"bert"}');
  const sha = createHash('sha256').update(body).digest('hex');
  const spec = (hash: string): ModelSpec => ({
    key: 'jina-code', repo: 'org/model', revision: 'abc123', dtype: 'q8', queryPrefix: '', documentPrefix: '', maxTokens: 512,
    files: { 'config.json': { size: body.length, sha256: hash } },
  });
  const fetchImpl = vi.fn(async () => new Response(body)) as unknown as typeof fetch;
  await expect(fetchModel(spec('0'.repeat(64)), { root, fetchImpl })).rejects.toThrow(/does not match the pinned/);
  expect(await stat(path.join(root, 'org/model/config.json')).catch(() => null)).toBeNull();
  await fetchModel(spec(sha), { root, fetchImpl });
  expect(await readFile(path.join(root, 'org/model/config.json'), 'utf8')).toBe(body.toString());
  expect((fetchImpl as any).mock.calls[1][0]).toBe('https://huggingface.co/org/model/resolve/abc123/config.json');
  // already in place and verified: no download
  await fetchModel(spec(sha), { root, fetchImpl });
  expect((fetchImpl as any).mock.calls).toHaveLength(2);
});
