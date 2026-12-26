import { expect, test, vi } from 'vitest';
import { chunks, DESC_MAX, discordPost, TRIES } from './discord';

const HOOK = 'https://discord.test/api/webhooks/1/x';
type Body = { allowed_mentions: unknown; embeds: { title: string; description: string }[] };
const body = (f: ReturnType<typeof vi.fn>, n: number) => JSON.parse(String((f.mock.calls[n]![1] as RequestInit).body)) as Body;

test('a long text is split on line ends under Discord limits, nothing lost', async () => {
  const text = Array.from({ length: 200 }, (_, i) => `line ${i} ${'w'.repeat(80)}`).join('\n');
  const f = vi.fn(async () => new Response(null, { status: 204 }));
  await discordPost(HOOK, { title: 'Report', description: text }, { doFetch: f as unknown as typeof fetch });
  expect(f.mock.calls.length).toBeGreaterThanOrEqual(5);
  const parts = f.mock.calls.map((_, i) => body(f, i));
  for (const p of parts) {
    expect(p.embeds).toHaveLength(1);
    expect(p.embeds[0]!.description.length).toBeLessThanOrEqual(4096);
    expect(p.embeds[0]!.title.length).toBeLessThanOrEqual(256);
    expect(p.allowed_mentions).toEqual({ parse: [] });
  }
  const joined = parts.map((p) => p.embeds[0]!.description).join('\n');
  expect(joined).toContain('line 0 ');
  expect(joined).toContain('line 199 ');
  expect(parts[0]!.embeds[0]!.title).toBe(`Report (1/${parts.length})`);
  expect(chunks('a'.repeat(DESC_MAX * 2 + 5)).every((c) => c.length <= DESC_MAX)).toBe(true);
});

test('a 429 waits retry_after, then sends; endless 429 or another error throws', async () => {
  const slept: number[] = [];
  const sleep = async (ms: number) => { slept.push(ms); };
  const replies = [new Response(JSON.stringify({ retry_after: 1.5 }), { status: 429 }), new Response(null, { status: 204 })];
  const f = vi.fn(async () => replies.shift()!);
  await discordPost(HOOK, { title: 't', description: 'b' }, { doFetch: f as unknown as typeof fetch, sleep });
  expect(f).toHaveBeenCalledTimes(2);
  expect(slept).toEqual([1500]);
  const always = vi.fn(async () => new Response(JSON.stringify({ retry_after: 0.2 }), { status: 429 }));
  await expect(discordPost(HOOK, { title: 't', description: 'b' }, { doFetch: always as unknown as typeof fetch, sleep })).rejects.toThrow();
  expect(always).toHaveBeenCalledTimes(TRIES);
  const notFound = vi.fn(async () => new Response('no', { status: 404 }));
  await expect(discordPost(HOOK, { title: 't', description: 'b' }, { doFetch: notFound as unknown as typeof fetch })).rejects.toThrow(/404/);
  await expect(discordPost('', { title: 't', description: 'b' })).rejects.toThrow();
});
