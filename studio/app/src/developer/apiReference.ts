// The public API reference (/docs/api, landing/ApiDocs.tsx, and its markdown copy /docs/api.md): the one place its
// words live. It says what an agent or a programmer needs and nothing about how the server is built (docs/API.md
// has that). Tests keep it equal to the server: every MCP tool with its arguments (server/src/agentApi/mcp.test.ts
// lists the tools the server really has), and docs/API.md's tool table (server/src/agentApi/guide.test.ts).
// Plain data, no browser imports. Never names the music engine.
import type { Lang } from '@shawarma/shared';
import { layOver, type Words } from '../landing/layOver';
import { API_REFERENCE_AR } from './apiReference.ar';
import { API_URL, MCP_URL } from './setup';

export interface ApiArg { name: string; type: string; required?: boolean; what: string }
export interface ApiTool {
  /** The MCP tool's name. */
  name: string;
  what: string;
  args: ApiArg[];
  /** The same thing on the web API: method and path(s). */
  v1: string[];
  /** Who pays: Free, Pro, or the monthly chat use. */
  plan: string;
}

export const API_INTRO =
  'Shawarma makes instrumental music from words, and changes only the part you ask for. Every track is code, so a change is an edit and every version is kept. Your agent can use it through the MCP server, and your own code through the web API. Both have the same tools.';

export const API_DOORS: { name: string; address: string; what: string }[] = [
  { name: 'MCP server', address: MCP_URL, what: 'For agents such as Claude Code, Codex, Cursor, Claude.ai and ChatGPT. Streamable HTTP, one POST per request.' },
  { name: 'Web API', address: API_URL, what: 'For your own code. JSON over HTTPS, the same tools as routes.' },
];

export const API_AUTH: string[] = [
  'Every request needs the header Authorization: Bearer <token>. The one exception: on the MCP server, connecting, listing the tools, guide, list_sounds and check_code work without it.',
  'The token is an API key (it starts with shk_) or a sign-in token that Claude.ai or ChatGPT gets when you connect them (OAuth, it starts with sha_).',
  'Make a key on the Development page, in your account menu. The key is shown once. You can revoke it at any time, and it stops at once.',
  'A key cannot change billing, delete your account, or make other keys.',
  'Without a token, or with a bad one, the answer is 401. A token without the scope a call needs gets 403 insufficient_scope.',
];

export const API_SCOPES: { scope: string; allows: string }[] = [
  { scope: 'songs:read', allows: 'get_song, list_songs, the versions, list_sounds, guide, check_code' },
  { scope: 'songs:write', allows: 'write_song, restore_version, share_song' },
  { scope: 'songs:compose', allows: 'make_song, change_song (counts toward your monthly chat use)' },
  { scope: 'audio:export', allows: 'export_audio (Free: 3 MP3s a month), get_loop, get_parts, make_set (Pro)' },
];

const songId: ApiArg = { name: 'song_id', type: 'string', required: true, what: 'The track’s id, from make_song, write_song or list_songs.' };
const wait: ApiArg = { name: 'wait_seconds', type: 'number', what: 'How long to wait for the result before the answer is a job (default 40, at most 55).' };

export const API_TOOLS: ApiTool[] = [
  {
    name: 'make_song', what: 'Shawarma writes a new track from words: style, mood, instruments, tempo, length. Saves it and returns its id, code and a note.',
    args: [
      { name: 'description', type: 'string', required: true, what: 'What the track should be, in words.' },
      { name: 'title', type: 'string', what: 'The track’s name (default: from the description).' },
      { name: 'length_seconds', type: 'number', what: 'About how long the track should be (5 to 600).' },
      wait,
    ],
    v1: ['POST /v1/songs {description, title?, length_seconds?}'], plan: 'Monthly chat use (Pro; Free only on its 5 free changes a week)',
  },
  {
    name: 'change_song', what: 'Changes only what you ask for (“make the drums heavier”) and saves a new version.',
    args: [songId, { name: 'request', type: 'string', required: true, what: 'What to change, in words.' }, wait],
    v1: ['POST /v1/songs/:id/changes {request}'], plan: 'Monthly chat use',
  },
  { name: 'get_song', what: 'A track’s name, code, newest versions and share link.', args: [songId], v1: ['GET /v1/songs/:id'], plan: 'Free' },
  { name: 'list_songs', what: 'Your tracks, newest first, with their ids.', args: [], v1: ['GET /v1/songs'], plan: 'Free' },
  {
    name: 'restore_version', what: 'Makes an earlier version the newest one again. It is saved as a new version, so nothing is lost.',
    args: [songId, { name: 'version_id', type: 'string', required: true, what: 'The version’s id, from get_song.' }],
    v1: ['GET /v1/songs/:id/versions', 'GET /v1/songs/:id/versions/:vid', 'POST /v1/songs/:id/versions/:vid/restore'], plan: 'Free',
  },
  {
    name: 'share_song', what: 'A public link (shawarma.example/s/…) that plays in any browser without signing in. Sharing again updates the same link.',
    args: [songId, { name: 'nickname', type: 'string', what: 'The maker’s name on the page. Needed only the first time you share.' }],
    v1: ['POST /v1/songs/:id/share {nickname?}'], plan: 'Free',
  },
  {
    name: 'export_audio', what: 'Makes an MP3 or WAV file of the track, up to 5 minutes, and returns a download link for the same key.',
    args: [songId, { name: 'format', type: '"mp3" | "wav"', what: 'mp3 (default) or wav.' }, { name: 'version_id', type: 'string', what: 'A version to download (default: the newest).' }, { name: 'length_seconds', type: 'number', what: 'Makes the file exactly this long, from 5 to 180, with a real ending. The track stays as it is.' }, wait],
    v1: ['POST /v1/songs/:id/exports {format?, version_id?, length_seconds?}', 'GET /v1/jobs/:id/audio'], plan: 'Free: 3 MP3s a month. WAV: Pro',
  },
  {
    name: 'get_loop', what: 'Files of the track for a game engine: WAV and OGG that repeat with no gap, with the repeat points in the files, an intro, the tempo and key, scripts for Godot and Unity, a tempo sheet for FMOD and Wwise, credits, a rights certificate, and AI-disclosure text for Steam and itch.io. If it answers “working”, call it again.',
    args: [songId, wait],
    v1: ['POST /v1/songs/:id/loop', 'GET /v1/songs/:id/game-files.zip', 'GET /v1/songs/:id/game-files/:folder/:file'], plan: 'Pro',
  },
  {
    name: 'get_parts', what: 'The track as three layers that play together (calm, tense, fight), four short sounds in its key (win, lose, pickup, levelup), and a small web player and scripts for Godot and Unity that change on the bar line.',
    args: [songId, wait],
    v1: ['POST /v1/songs/:id/parts'], plan: 'Pro',
  },
  {
    name: 'make_set', what: 'Music for a whole game in one key and speed: menu, level, boss, win and lose. Give one of song_id, theme_from, code or description. Only description spends AI use.',
    args: [
      { name: 'song_id', type: 'string', what: 'Make the set from this track.' },
      { name: 'theme_from', type: 'string', what: 'The id of a track. The new set has its melody in every scene, each time in another speed, mode, register and instrument.' },
      { name: 'theme_scene', type: 'string', what: 'With theme_from: the scene the melody comes from (default: the first).' },
      { name: 'code', type: 'string', what: 'A track your agent wrote, with one scene per section (the guide shows how).' },
      { name: 'title', type: 'string', what: 'The new track’s name (with theme_from, code or description).' },
      { name: 'description', type: 'string', what: 'The game and its mood, in words. Shawarma composes it, from your monthly chat use.' },
      { name: 'scenes', type: 'string[]', what: 'With description or theme_from: the scenes to write (default Menu, Level, Boss, Win, Lose).' },
      wait,
    ],
    v1: ['POST /v1/sets {song_id} or {theme_from, theme_scene?, title?, scenes?} or {code, title?} or {description, title?, scenes?}'], plan: 'Pro',
  },
  {
    name: 'list_sounds', what: 'The sounds tracks can use: many Arabic sounds (darbuka, riq, oud, ney, and maqam scales), drums and drum machines, synths, and other recorded instruments (bongos, congas, sung voices, rain and more).',
    args: [{ name: 'query', type: 'string', what: 'Part of a sound name to search for, for example "guitar".' }],
    v1: ['GET /v1/sounds?query='], plan: 'Free',
  },
  {
    name: 'write_song', what: 'Saves music code your agent wrote, as a new track or a new version. Shawarma checks it first and refuses code that does not play. No AI cost.',
    args: [
      { name: 'code', type: 'string', required: true, what: 'The whole track as Shawarma music code (up to 100,000 characters).' },
      { name: 'title', type: 'string', what: 'A new track’s name.' },
      { name: 'song_id', type: 'string', what: 'Save a new version of this track instead.' },
      { name: 'message', type: 'string', what: 'What changed, for the version list.' },
    ],
    v1: ['POST /v1/songs {title, code}', 'PUT /v1/songs/:id/code {code}'], plan: 'Free',
  },
  {
    name: 'check_code', what: 'Checks music code without saving it: whether it plays, the error if not, the sounds it uses and how long it is.',
    args: [{ name: 'code', type: 'string', required: true, what: 'Shawarma music code to check.' }],
    v1: ['POST /v1/check {code}'], plan: 'Free',
  },
  { name: 'guide', what: 'A short guide to writing Shawarma music code. Read it before write_song.', args: [], v1: ['GET /v1/guide'], plan: 'Free' },
  {
    name: 'get_job', what: 'The state of a long request (make_song, change_song, export_audio): queued, running, done with the result, or failed with why. Can wait for it.',
    args: [{ name: 'job_id', type: 'string', required: true, what: 'The job’s id.' }, wait],
    v1: ['GET /v1/jobs/:id?wait='], plan: 'Free',
  },
];

export const API_LONG_WORK: string[] = [
  'Composing and audio can take a while. A request waits up to wait_seconds (default 40, at most 55) for the result.',
  'If it is not ready, the web API answers 202 with { job }, a Location header and Retry-After. The MCP server answers with the job and says to call get_job.',
  'An update to Shawarma does not lose the work: the job carries on after it.',
  'You have one AI reply running at a time, shared with the app’s chat. A second one while one runs gets 409 busy with Retry-After.',
];

export const API_PLANS: { what: string; free: string; pro: string }[] = [
  { what: 'make_song, change_song', free: 'Only on the 5 free changes a week, then 402 pro_required', pro: 'The monthly chat use, and top-ups' },
  { what: 'write_song, restore_version', free: '30 new tracks a day (within your 3 projects), 300 saves a day', pro: '1000 new tracks and 3000 saves a day' },
  { what: 'check_code', free: '300 a day', pro: '3000 a day' },
  { what: 'export_audio', free: '3 MP3s a month, the same 3 as in the app; then 402 free_mp3. WAV: 402 pro_export', pro: 'Yes, up to 5 minutes of audio' },
  { what: 'get_loop, get_parts, make_set', free: '402 pro_game', pro: 'Yes, 10 packs of files a day, for tracks up to 3 minutes' },
];

export const API_LIMITS: string[] = [
  'Per key or connection: 300 requests in 10 minutes, and 30 compositions an hour.',
  'Code up to 100,000 characters. At most 20 keys per person.',
  'Without a token on the MCP server: 60 messages a minute, 10 of them code checks.',
  'Over a limit, the answer is 429 with Retry-After.',
];

export const API_EXAMPLE = `curl ${API_URL}/songs \\
  -H "Authorization: Bearer shk_…" \\
  -H "Content-Type: application/json" \\
  -d '{"description": "calm 20-second intro for a podcast"}'`;

export const API_EXAMPLE_ANSWER = `{
  "song": { "id": "calm-20-second-intro", "name": "Calm 20-second intro", "app_url": "https://shawarma.example/open?song=…" },
  "version": { "n": 1 },
  "reply": "A soft piano intro with light drums, 20 seconds.",
  "job": { "id": "…", "status": "done" }
}`;

/** The reference's words as one piece, so a language can lay its own over them (lists by place; names, types,
 *  routes, scopes and the examples stay as they are). */
export interface ApiReference {
  intro: string;
  doors: typeof API_DOORS;
  auth: string[];
  scopes: typeof API_SCOPES;
  tools: ApiTool[];
  longWork: string[];
  plans: typeof API_PLANS;
  limits: string[];
}
const API_REFERENCE: ApiReference = {
  intro: API_INTRO, doors: API_DOORS, auth: API_AUTH, scopes: API_SCOPES, tools: API_TOOLS, longWork: API_LONG_WORK, plans: API_PLANS, limits: API_LIMITS,
};
/** A language's words (e.g. an Arabic content file, developer/content/apiReference.ar.ts). */
const API_REFERENCE_IN: Partial<Record<Lang, Words<ApiReference>>> = { ar: API_REFERENCE_AR };
export const apiReferenceFor = (l: Lang): ApiReference => layOver(API_REFERENCE, API_REFERENCE_IN[l]);
