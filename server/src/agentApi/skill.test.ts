// /skill.md, the skill file a coding agent saves: the format the agents need, the free path first, only tools the server
// has, no engine name, and the guide's own rules in it.
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { TOOL_SCOPES } from './doors';
import { GUIDE_SHAPE, SCALES } from './guide';
import { OPEN_TOOLS } from './openDoor';
import { SKILL_NAME, skillFile } from './skill';
import { SKILL_FOLDER } from '../../../studio/app/src/developer/setup';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const text = skillFile('https://shawarma.example/');

test('the front matter every agent reads: a name like its folder, a description that says when, within the limits', () => {
  const m = /^---\nname: ([a-z0-9-]{1,64})\ndescription: (.+)\n---\n/.exec(text);
  expect(m?.[1]).toBe(SKILL_NAME);
  expect(SKILL_FOLDER).toBe(SKILL_NAME);
  expect(m![2]).toMatch(/Use when/);
  expect(m![2].length).toBeLessThanOrEqual(1024);
  // plain YAML: a ": " inside an unquoted value would break it
  expect(m![2].replace(/^[^:]*: /, '')).not.toMatch(/: |\s#/);
});

test('the free path comes first, and names only tools the server has', () => {
  expect(text.indexOf('write_song')).toBeLessThan(text.indexOf('make_song'));
  const named = [...text.matchAll(/`([a-z]+_[a-z]+|guide)`/g)].map((x) => x[1]).filter((n) => n !== 'song_id');
  expect(named.length).toBeGreaterThan(6);
  for (const n of named) expect(Object.keys(TOOL_SCOPES), n).toContain(n);
  for (const n of ['guide', 'list_sounds', 'check_code']) expect(OPEN_TOOLS.has(n)).toBe(true);
});

test('the guide is in it once, without its own list of ways; no engine name, no licence words', () => {
  expect(text.split(GUIDE_SHAPE)).toHaveLength(2);
  expect(text).toContain(SCALES[0].notes);
  expect(text).not.toContain('Two ways to make a track');
  expect(text).not.toMatch(/strudel|tidal|licen[cs]e|open[- ]source|agpl/i);
});

test('served to anyone as text, on our own host only', async () => {
  const app = createApp(hostedTestDeps(kit(), oidc.url));
  const r = await app.request('/skill.md');
  expect(r.status).toBe(200);
  expect(r.headers.get('content-type')).toMatch(/^text\/markdown/);
  expect(await r.text()).toMatch(/^---\nname: shawarma-music\n/);
  expect((await app.request('http://evil.example/skill.md')).status).toBe(403);
});
