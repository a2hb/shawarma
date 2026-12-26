// The agent guide's examples play, and nothing an outside agent reads names the engine or speaks of licences.
import { expect, test } from 'vitest';
import { inspect } from '../check/client';
import { SERVER_INSTRUCTIONS, TOOL_SCOPES } from './doors';
import { GUIDE, GUIDE_MAQSUM, GUIDE_SET, GUIDE_SHAPE, SCALES, SOUND_GROUPS } from './guide';
import { scrub, searchSounds, titleFrom } from './service';
import { SCOPE_WORDS } from './credentials';

const NAME = /strudel|tidal/i;
const LICENCE = /licen[cs]e|open[- ]source|agpl|\bmit\b/i;

test('the guide, the server instructions and the scope words never name the engine or a licence', () => {
  for (const text of [GUIDE, SERVER_INSTRUCTIONS, JSON.stringify(SOUND_GROUPS), JSON.stringify(SCALES), JSON.stringify(SCOPE_WORDS)]) {
    expect(text).not.toMatch(NAME);
    expect(text).not.toMatch(LICENCE);
  }
  expect(GUIDE).toMatch(/Shawarma music code/);
});

test('every tool has a scope rule', () => {
  expect(Object.keys(TOOL_SCOPES).sort()).toEqual(['change_song', 'check_code', 'export_audio', 'get_job', 'get_loop', 'get_parts', 'get_song', 'guide', 'list_songs', 'list_sounds', 'make_set', 'make_song', 'restore_version', 'share_song', 'write_song']);
});

test('the guide\'s example songs play', async () => {
  for (const code of [GUIDE_SHAPE, GUIDE_MAQSUM, GUIDE_SET]) {
    const r = await inspect(code);
    expect(r.ok, r.error).toBe(true);
    expect(r.issues.filter((i) => /unknown sound/i.test(JSON.stringify(i)))).toEqual([]);
  }
});

test('the guide\'s sound names are sounds that play', async () => {
  const names = SOUND_GROUPS.filter((g) => !g.name.startsWith('Drum machines')).flatMap((g) => g.names);
  const r = await inspect(`s("${names.join(' ')}")`);
  expect(r.ok, r.error).toBe(true);
  expect(JSON.stringify(r.issues)).not.toMatch(/unknown/i);
});

test('the sound search finds the rain loops by name and by the words people use (rainfall, drizzle, مطر)', () => {
  const all = new Set(['bd', 'rain', 'rain_light', 'pink', 'brain_fake']);
  expect(searchSounds(all, 'rain')).toEqual(['brain_fake', 'rain', 'rain_light']);
  expect(searchSounds(all, 'rainfall')).toEqual(['rain']);
  expect(searchSounds(all, 'drizzle')).toEqual(['rain_light']);
  expect(searchSounds(all, 'مطر')).toEqual(['rain', 'rain_light']);
  expect(searchSounds(new Set(['bd']), 'rainfall')).toEqual([]);
  expect(SOUND_GROUPS.flatMap((g) => g.names)).toEqual(expect.arrayContaining(['rain', 'rain_light']));
});

test('scrub takes the engine\'s name out of check messages', () => {
  expect(scrub({ error: 'Error in @strudel/core: x is not a function', list: ['see strudel.cc/learn', 'TidalCycles'] }))
    .toEqual({ error: 'Error in music code: x is not a function', list: ['see music code', 'music code'] });
});

test('a new song\'s default title is the first words asked for', () => {
  expect(titleFrom('a calm 20-second intro for my podcast!')).toBe('A calm 20-second intro for');
  expect(titleFrom('!!!')).toBe('New track');
});

test('the public /developers page and the Development page name only tools, routes and limits the server has', async () => {
  const { readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { AGENT_LIMITS } = await import('./options');
  const { PLANS } = await import('../billing/plans');
  const studio = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../studio/app/src');
  const setup = readFileSync(path.join(studio, 'developer/setup.ts'), 'utf8');
  // the page, and its sample session (a content file per language; the English one)
  const page = ['landing/Developers.tsx', 'landing/content/developersSession.en.tsx'].map((f) => readFileSync(path.join(studio, f), 'utf8')).join('\n');
  const listed = [...setup.matchAll(/\{ name: '([^']+)', does:/g)].flatMap((m) => m[1].split(' / '));
  expect(listed.sort()).toEqual(Object.keys(TOOL_SCOPES).sort());
  // the session's calls use the tools' argument names
  for (const [tool, arg] of [['make_song', 'description'], ['change_song', 'request'], ['export_audio', 'format']]) expect(page).toMatch(new RegExp(`<code>${tool}</code>\\([^)]*\\b${arg}:`));
  expect(page).toContain('"description":');
  expect(setup).toContain(`Up to ${AGENT_LIMITS.daily.free.songs} tracks a day, and they count toward your ${PLANS.free.maxProjects} projects`);
});

test('docs/API.md\'s tool table and the public API reference name the same tools, routes and arguments', async () => {
  const { readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { API_TOOLS } = await import('../../../studio/app/src/developer/apiReference');
  const doc = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/API.md'), 'utf8');
  const table = doc.slice(doc.indexOf('| MCP tool | /v1 |'), doc.indexOf('### Two ways to compose'));
  for (const t of API_TOOLS) {
    const row = table.split('\n').find((l) => l.startsWith(`| \`${t.name}\``));
    expect(row, t.name).toBeDefined();
    for (const a of t.args.filter((x) => x.name !== 'wait_seconds')) expect(row, `${t.name} ${a.name}`).toContain(a.name);
    // the routes in the reference are the routes in the table (the versions row lists restore's two GETs)
    for (const r of t.v1) expect(table, `${t.name} ${r}`).toContain(r.split(' {')[0].split('?')[0]);
  }
});
