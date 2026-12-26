// The one-command setup of the coding agents (/developers): each saves the skill where that agent looks, with no key in it.
import { expect, test } from 'vitest';
import { CLIENTS, clientsFor, MCP_URL, SKILL_URL, TOOLS, toolsFor } from './setup';
import { TOOLS_AR } from './setup.ar';

const install = (id: string) => CLIENTS.find((c) => c.id === id)!.install!;

test('each coding agent has one command that saves our skill file in its own skills folder', () => {
  // code.claude.com/docs/en/skills; learn.chatgpt.com/docs/build-skills (Codex); Cursor reads ~/.agents/skills too
  expect(install('claude-code')).toContain('~/.claude/skills/shawarma-music/SKILL.md');
  for (const id of ['codex', 'cursor']) expect(install(id)).toContain('~/.agents/skills/shawarma-music/SKILL.md');
  for (const id of ['claude-code', 'codex', 'cursor']) {
    expect(install(id)).toContain(SKILL_URL);
    expect(install(id), 'nothing downloaded is run').not.toMatch(/\|\s*(ba|z)?sh|sudo/);
    expect(install(id)).not.toMatch(/shk_|Bearer/);
    // one command: every line but the last goes on
    for (const l of install(id).split('\n').slice(0, -1)) expect(l.endsWith('\\')).toBe(true);
  }
  expect(install('claude-code')).toContain(`claude mcp add --scope user --transport http shawarma ${MCP_URL}`);
  expect(install('codex')).toContain(`codex mcp add shawarma --url ${MCP_URL}`);
});

test('Arabic: its own words, the same command', () => {
  for (const c of clientsFor('ar').filter((x) => x.install)) {
    const en = CLIENTS.find((x) => x.id === c.id)!;
    expect(c.install).toBe(en.install);
    expect(c.after).toMatch(/[\u0600-\u06ff]/);
  }
});

test('Arabic: every tool has its own words, in the tools\' order (they are laid over by place)', () => {
  expect(TOOLS_AR).toHaveLength(TOOLS.length);
  const ar = toolsFor('ar');
  for (const t of ar) expect(t.does, t.name).toMatch(/[\u0600-\u06ff]/);
  const does = (name: string) => ar.find((t) => t.name === name)!.does;
  expect(does('get_loop / get_parts')).toContain('للألعاب');
  expect(does('list_sounds')).toContain('دربوكة');
});
