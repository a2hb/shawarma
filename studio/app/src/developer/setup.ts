// Shawarma for agents: the words both screens share. The Development page (signed in) and the public /developers
// page show the same setup lines, the same tools and the same plan rules, so they cannot drift. They match the
// server (server/src/agentApi: doors.ts TOOL_SCOPES, options.ts AGENT_LIMITS); a server test reads this file. The
// English lists here are the source; the *For(lang) functions pick a language's words (an Arabic content file, e.g.
// developer/content/setup.ar.ts, in the same shape), falling back to English. Tool names and lines stay.
import type { Lang } from '@shawarma/shared';
import { lang as pageLang, t } from '../i18n';
import { byLang } from '../i18n/content';
import { layOver, type Words } from '../landing/layOver';
import { CLIENTS_AR, PLAN_NOTE_AR, TOOLS_AR } from './setup.ar';

/** Where agents connect. */
export const MCP_URL = 'https://shawarma.example/mcp';
export const API_URL = 'https://shawarma.example/v1';
/** The skill file for coding agents (server agentApi/skill.ts) and the folder it goes in, named like the skill. */
export const SKILL_URL = 'https://shawarma.example/skill.md';
export const SKILL_FOLDER = 'shawarma-music';
/** What a key looks like before you have one. */
export const KEY_PLACEHOLDER = 'shk_…';

export type ClientId = 'claude-code' | 'codex' | 'cursor' | 'claude-ai' | 'chatgpt';

export interface AgentClient {
  id: ClientId;
  name: string;
  /** How it signs in: a key you paste, or a sign-in to Shawarma from the app (OAuth). */
  auth: 'key' | 'sign-in';
  /** Where the lines go, in a few words. */
  where: string;
  /** The lines to paste (key clients), with the key filled in when there is one; `url` is the MCP address (default MCP_URL). */
  snippet?: (key: string, url?: string) => string;
  /** Coding agents: one command that saves the skill and, where the app can sign in by itself, adds the server. No key in it. */
  install?: string;
  /** What to do after `install`, in a few words. */
  after?: string;
  /** The steps (sign-in clients). */
  steps?: string[];
}

const saveSkill = (folder: string) => `mkdir -p ${folder}/${SKILL_FOLDER} \\\n  && curl -fsSL ${SKILL_URL} \\\n  -o ${folder}/${SKILL_FOLDER}/SKILL.md`;

export const CLIENTS: AgentClient[] = [
  {
    id: 'claude-code', name: 'Claude Code', auth: 'key', where: 'Run this once in your terminal.',
    install: `${saveSkill('~/.claude/skills')} \\\n  && claude mcp add --scope user --transport http shawarma ${MCP_URL}`,
    after: 'Then ask for a track. To save one, type /mcp, choose shawarma and sign in.',
    snippet: (key, url = MCP_URL) => `claude mcp add --transport http shawarma ${url} \\\n  --header "Authorization: Bearer ${key}"`,
  },
  {
    id: 'codex', name: 'Codex', auth: 'key', where: 'Add this to ~/.codex/config.toml, then put the key in your shell profile.',
    install: `${saveSkill('~/.agents/skills')} \\\n  && codex mcp add shawarma --url ${MCP_URL}`,
    after: 'It opens the sign-in; a free account is enough. To do it later: codex mcp login shawarma.',
    snippet: (key, url = MCP_URL) => `[mcp_servers.shawarma]\nurl = "${url}"\nbearer_token_env_var = "SHAWARMA_API_KEY"\n\n# in ~/.zshrc or ~/.bashrc\nexport SHAWARMA_API_KEY="${key}"`,
  },
  {
    id: 'cursor', name: 'Cursor', auth: 'key', where: 'Add this to ~/.cursor/mcp.json (or .cursor/mcp.json in a project). Cursor uses a key: it has no sign-in to Shawarma.',
    install: saveSkill('~/.agents/skills'),
    after: 'Then add the server with a key, below: Cursor cannot sign in to Shawarma by itself.',
    snippet: (key, url = MCP_URL) => `{\n  "mcpServers": {\n    "shawarma": {\n      "url": "${url}",\n      "headers": { "Authorization": "Bearer ${key}" }\n    }\n  }\n}`,
  },
  {
    id: 'claude-ai', name: 'Claude.ai', auth: 'sign-in', where: 'No key to copy: you sign in to Shawarma.',
    steps: ['Open Settings, then Connectors.', 'Choose Add custom connector and paste the address above.', 'Choose Connect, sign in to Shawarma and choose Allow.'],
  },
  {
    id: 'chatgpt', name: 'ChatGPT', auth: 'sign-in', where: 'No key to copy: you sign in to Shawarma.',
    steps: ['Open Settings, then Apps and connectors. Under Advanced settings, turn on developer mode (custom connectors need it).', 'Choose Create, paste the address above and choose OAuth.', 'Sign in to Shawarma and choose Allow.'],
  },
];

export type Payer = 'allowance' | 'pro' | 'mp3' | 'free';
export interface AgentTool { name: string; does: string; pays: Payer }

/** The tools an agent gets (MCP), the same as the /v1 API. */
export const TOOLS: AgentTool[] = [
  { name: 'make_song', does: 'A new track from words: style, mood, length.', pays: 'allowance' },
  { name: 'change_song', does: 'Changes only what was asked and saves a new version.', pays: 'allowance' },
  { name: 'get_song / list_songs', does: 'Title, code, versions and links.', pays: 'free' },
  { name: 'restore_version', does: 'Goes back to an earlier version.', pays: 'free' },
  { name: 'share_song', does: 'A public link that plays without signing in.', pays: 'free' },
  { name: 'export_audio', does: 'An MP3 or WAV file of the track.', pays: 'mp3' },
  { name: 'get_loop / get_parts', does: 'Files for a game: repeats with no gap, three layers, short sounds, scripts for Godot and Unity.', pays: 'pro' },
  { name: 'make_set', does: 'Menu, level, boss, win and lose music in one key and speed.', pays: 'pro' },
  { name: 'list_sounds', does: 'Many Arabic sounds (darbuka, riq, oud, ney, maqam scales), drum kits and instruments.', pays: 'free' },
  { name: 'write_song', does: 'Your agent writes the music code; Shawarma checks it and saves it.', pays: 'free' },
  { name: 'check_code / guide', does: 'Finds mistakes in music code, and a short guide for the agent.', pays: 'free' },
  { name: 'get_job', does: 'Follows a long request (composing, audio) until it is ready.', pays: 'free' },
];

/** Who pays, in English (the "Made for" pages' English content; pages drawn in the page's language use payerLabel). */
export const PAYER_LABEL: Record<Payer, string> = {
  allowance: 'Pro, from your monthly chat use',
  pro: 'Pro',
  mp3: '3 MP3s a month on Free, all files on Pro',
  free: 'Free',
};

/** Who pays for a tool, in the page's language. */
export const payerLabel = (p: Payer): string => t(p === 'allowance' ? 'made.dev.payer.allowance' : p === 'pro' ? 'made.dev.payer.pro' : p === 'mp3' ? 'made.dev.payer.mp3' : 'made.dev.payer.free');

/** The two ways to compose, and which plan has which. */
export const PLAN_NOTE = {
  pro: 'Shawarma composes from your words, from the same monthly use as the chat in the app, and your agent can download every track as MP3 or WAV.',
  free: 'Your agent writes the music code itself, and Shawarma checks, saves, plays and shares it. Up to 30 tracks a day, and they count toward your 3 projects. 3 MP3 downloads a month.',
};

/* The words above in a language (Arabic words go in the same shape: lists by place). */
const CLIENTS_IN: Partial<Record<Lang, Words<AgentClient[]>>> = { ar: CLIENTS_AR };
const TOOLS_IN: Partial<Record<Lang, Words<AgentTool[]>>> = { ar: TOOLS_AR };
export const clientsFor = (l: Lang = pageLang()): AgentClient[] => layOver(CLIENTS, CLIENTS_IN[l]);
export const toolsFor = (l: Lang = pageLang()): AgentTool[] => layOver(TOOLS, TOOLS_IN[l]);
export const planNoteFor = (l: Lang = pageLang()): typeof PLAN_NOTE => byLang<typeof PLAN_NOTE>({ en: PLAN_NOTE, ar: PLAN_NOTE_AR }, l);
