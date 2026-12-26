// The two doors into the agent service: the web API (/v1, REST and JSON) and the MCP server (/mcp, Streamable
// HTTP, stateless: every request stands alone, so a release never cuts a session). Both take only a Bearer
// key or OAuth token (bearer.ts; /mcp also answers a few harmless messages without one: openDoor.ts), answer any origin (no cookies are involved), and only this site's host.
import { MAX_FIT_SEC, MIN_FIT_SEC, RIGHTS_AGENT } from '@shawarma/shared';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { hostAllowed } from '../http/guard';
import type { Queryable } from '../db';
import { hitRate, type RateRule } from '../auth/limits';
import { bearerAuth, scopeRefusal, type AgentEnv } from './bearer';
import type { Caller, Scope } from './credentials';
import { ApiError, statusFor, type AgentService } from './service';
import { ARABIC_SOUNDS_LINE } from './arabicLine';
import { isDiscoverProbe, isOpenBody, noDiscover, OPEN_TOOLS, openLimit, signsInFirst, type OpenRates } from './openDoor';

export interface DoorDeps {
  db: Queryable; publicUrl: string; service: AgentService;
  /** Per key or connection; null: off. */
  rate: RateRule | null;
  /** Per person, over all their keys and connections; null: off. */
  userRate?: RateRule | null;
  /** /mcp without a token (openDoor.ts); null: off. */
  openRates?: OpenRates | null;
}

const BODY_LIMIT = 1024 * 1024;
/**
 * The most JSON-RPC messages one /mcp request may carry. The SDK takes up to 100 and runs them all at once, so a
 * batch would multiply the request limit (MCP 2025-06-18 dropped batches; older clients send a few at most).
 */
export const MAX_BATCH = 10;

function common(app: Hono<any>, path: string, publicUrl: string): void {
  const publicHost = new URL(publicUrl).host;
  const host: MiddlewareHandler = async (c, next) => {
    if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, publicHost)) return c.json({ error: 'forbidden host' }, 403);
    await next();
  };
  app.use(path, host, cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type', 'Accept', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'Last-Event-ID'],
    exposeHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'Retry-After', 'Location'],
    maxAge: 86400,
  }), bodyLimit({ maxSize: BODY_LIMIT, onError: (c) => c.json({ error: `request body larger than ${BODY_LIMIT} bytes`, code: 'too_large' }, 413) }));
}

const errorBody = (e: ApiError) => ({ error: e.message, code: e.code, ...e.extra });

// ---- /v1 -----------------------------------------------------------------------------------------------------

export function registerV1(app: Hono<AgentEnv>, deps: DoorDeps): void {
  const { service: s, publicUrl } = deps;
  common(app, '/v1/*', publicUrl);
  app.use('/v1/*', bearerAuth({ db: deps.db, publicUrl, door: '/v1', rate: deps.rate, userRate: deps.userRate ?? null }));

  const fail = (c: Context, e: unknown) => {
    if (!(e instanceof ApiError)) throw e;
    if (e.code === 'insufficient_scope') return scopeRefusal(c, publicUrl, '/v1', c.get('caller'), e.extra.scope as Scope)!;
    if (e.retryAfterSec) c.header('Retry-After', String(e.retryAfterSec));
    return c.json(errorBody(e), e.status as 400);
  };
  const body = async (c: Context): Promise<Record<string, unknown>> => {
    try {
      const b = await c.req.json();
      return b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    } catch { return {}; }
  };
  const route = (fn: (c: Context<AgentEnv>, caller: Caller) => Promise<Response>) => async (c: Context<AgentEnv>) => {
    try { return await fn(c, c.get('caller')); } catch (e) { return fail(c, e); }
  };
  type Job = Awaited<ReturnType<AgentService['getJob']>>['job'];
  /** A job's answer: its result when done, the failure's status, or 202 and where to poll. */
  const jobAnswer = (c: Context, job: Job, done: 200 | 201) => {
    if (job.status === 'done') return c.json({ ...(job as { result: object }).result, job }, done);
    if (job.status === 'failed') {
      const err = (job as { error: { message: string; code: string } }).error;
      return c.json({ error: err.message, code: err.code, ...((job as { result?: object }).result ?? {}), job }, statusFor(err.code) as 400);
    }
    c.header('Location', job.poll_url);
    c.header('Retry-After', String((job as { retry_after_sec?: number }).retry_after_sec ?? 3));
    return c.json({ job }, 202);
  };

  app.get('/v1/me', route(async (c, caller) => c.json({
    user: { email: caller.user.email, name: caller.user.name },
    credential: { kind: caller.credential.kind, name: caller.credential.name, scopes: caller.credential.scopes },
  })));
  app.get('/v1/songs', route(async (c, caller) => c.json(await s.listSongs(caller))));
  // with "code": the agent's own song (write_song); with "description": Shawarma composes (make_song)
  app.post('/v1/songs', route(async (c, caller) => {
    const b = await body(c);
    if (b.code !== undefined) {
      const r = await s.writeSong(caller, { ...b, song_id: undefined });
      return c.json(r, 201);
    }
    return jobAnswer(c, await s.makeSong(caller, b), 201);
  }));
  app.get('/v1/songs/:id', route(async (c, caller) => c.json(await s.getSong(caller, c.req.param('id')!))));
  app.put('/v1/songs/:id/code', route(async (c, caller) => c.json(await s.writeSong(caller, { ...(await body(c)), song_id: c.req.param('id')! }))));
  app.post('/v1/songs/:id/changes', route(async (c, caller) => jobAnswer(c, await s.changeSong(caller, c.req.param('id')!, await body(c)), 200)));
  app.get('/v1/songs/:id/versions', route(async (c, caller) => c.json(await s.listVersions(caller, c.req.param('id')!))));
  app.get('/v1/songs/:id/versions/:vid', route(async (c, caller) => c.json(await s.getVersion(caller, c.req.param('id')!, c.req.param('vid')!))));
  app.post('/v1/songs/:id/versions/:vid/restore', route(async (c, caller) => c.json(await s.restoreVersion(caller, c.req.param('id')!, c.req.param('vid')!))));
  app.post('/v1/songs/:id/share', route(async (c, caller) => c.json(await s.share(caller, c.req.param('id')!, await body(c)))));
  app.post('/v1/songs/:id/exports', route(async (c, caller) => jobAnswer(c, await s.exportAudio(caller, c.req.param('id')!, await body(c)), 200)));
  // the game files (game.ts): 200 with every file's address, or 202 while they are made (the same call again looks)
  const gameAnswer = (c: Context, r: { status: 'done' | 'working'; retry_after_sec?: number }) => {
    if (r.status === 'done') return c.json(r, 200);
    c.header('Retry-After', String(r.retry_after_sec ?? 10));
    return c.json(r, 202);
  };
  app.post('/v1/songs/:id/loop', route(async (c, caller) => gameAnswer(c, await s.getLoop(caller, c.req.param('id')!, (await body(c)).wait))));
  app.post('/v1/songs/:id/parts', route(async (c, caller) => gameAnswer(c, await s.getParts(caller, c.req.param('id')!, (await body(c)).wait))));
  app.post('/v1/sets', route(async (c, caller) => {
    const r = await s.makeSet(caller, await body(c));
    return 'job' in r ? jobAnswer(c, r.job, 201) : gameAnswer(c, r.files);
  }));
  // the files themselves, for a key or connection of the track's owner
  const GAME_TYPES: Record<string, string> = { wav: 'audio/wav', ogg: 'audio/ogg', mp3: 'audio/mpeg', json: 'application/json', js: 'text/javascript; charset=utf-8', html: 'text/plain; charset=utf-8', gd: 'text/plain; charset=utf-8', cs: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', png: 'image/png', svg: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8', zip: 'application/zip' };
  const gameFile = (name: (c: Context) => string | null) => route(async (c, caller) => {
    const f = await s.gameFile(caller, c.req.param('id')!, name(c));
    c.header('Content-Type', GAME_TYPES[f.name.split('.').at(-1)!] ?? 'application/octet-stream');
    c.header('Content-Length', String(f.bytes));
    c.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'private, no-store');
    return c.body(Readable.toWeb(f.stream ?? createReadStream(f.path)) as ReadableStream, 200);
  });
  app.get('/v1/songs/:id/game-files.zip', gameFile(() => null));
  app.get('/v1/songs/:id/game-files/:file', gameFile((c) => c.req.param('file')!));
  app.get('/v1/songs/:id/game-files/:folder/:file', gameFile((c) => `${c.req.param('folder')}/${c.req.param('file')}`));
  app.post('/v1/check', route(async (c, caller) => c.json(await s.checkCode(caller, (await body(c)).code))));
  app.get('/v1/sounds', route(async (c, caller) => c.json(await s.sounds(caller, c.req.query('query')))));
  app.get('/v1/guide', route(async (c, caller) => c.json(s.guide(caller))));
  app.get('/v1/jobs/:id', route(async (c, caller) => c.json(await s.getJob(caller, c.req.param('id')!, c.req.query('wait')))));
  // an export's file, for the key or connection that asked for it (export_audio's url)
  app.get('/v1/jobs/:id/audio', route(async (c, caller) => {
    const f = await s.audioFile(caller, c.req.param('id')!);
    const st = await stat(f.path);
    c.header('Content-Type', f.format === 'wav' ? 'audio/wav' : 'audio/mpeg');
    c.header('Content-Length', String(st.size));
    c.header('Content-Disposition', `attachment; filename="${f.name.replace(/[^\w.-]+/g, '_')}"`);
    c.header('Cache-Control', 'private, no-store');
    return c.body(Readable.toWeb(createReadStream(f.path)) as ReadableStream, 200);
  }));
  app.all('/v1/*', (c) => c.json({ error: 'There is nothing at this address. See the API guide: /developers.', code: 'not_found' }, 404));
}

// ---- /mcp ----------------------------------------------------------------------------------------------------

/** The scope each tool needs (checked before the call, so a client can step up: 403 insufficient_scope). */
export const TOOL_SCOPES: Record<string, Scope | null> = {
  list_songs: 'songs:read', get_song: 'songs:read', list_sounds: 'songs:read', guide: 'songs:read', check_code: 'songs:read', get_job: null,
  write_song: 'songs:write', restore_version: 'songs:write', share_song: 'songs:write',
  make_song: 'songs:compose', change_song: 'songs:compose', export_audio: 'audio:export',
  // make_set composes only when it is given words: startCompose asks for songs:compose then
  get_loop: 'audio:export', get_parts: 'audio:export', make_set: 'audio:export',
};

export const SERVER_INSTRUCTIONS = `Shawarma (shawarma.example) is a music app where tracks are written as music code. It has many Arabic sounds (maqam scales such as Hijaz, the maqsum rhythm on darbuka, riq, oud, ney) next to drums and synths. ${ARABIC_SOUNDS_LINE} Use it when the person wants to make, change, play, share or download a track, a beat, a loop or background music. A track can be changed part by part ("busier drums" changes only the drums), and every change is saved as a new version (a track keeps its newest 500 versions; older ones are deleted).
The tracks are the signed-in person's own Shawarma tracks. Two ways to compose:
- Shawarma composes: make_song (from words) and change_song. Needs Shawarma Pro (it counts toward the person's monthly chat use); Free accounts only get a few free tries.
- You compose: read guide and list_sounds, test with check_code, save with write_song. Works on Free, no AI cost.
Before the person signs in, guide, list_sounds and check_code work; every other tool asks for a sign-in (a free account works).
To look: list_songs, get_song. restore_version makes an earlier version the newest again.
share_song makes a public page for a track that anyone with the link can play; do it only when the person asks to share. export_audio makes an MP3 or WAV file (Free: 3 MP3s a month, WAV needs Pro).
For a game (Pro): get_loop gives a track as files that repeat with no gap, with an intro; get_parts gives three layers (calm, tense, fight) that play together, and win, lose, pickup and levelup sounds in its key; make_set gives menu, level, boss, win and lose music that share a key and a speed. Every answer has a script for Godot and one for Unity that loop the files and change the level on the bar line, a tempo sheet for FMOD and Wwise, a small web player for a browser game, and the track's rights certificate with its public page. If you write the track yourself, no AI use of Shawarma is spent.
${RIGHTS_AGENT} Tell the person which plan their use needs before they publish.
Long work (composing, audio) may answer with a job: call get_job with its job_id until it is done.
Track ids are the "id" values from list_songs or from a result. Every track has an app_url that opens it in the Shawarma app.`;

/** What each tool does to the person's things (MCP tool annotations; Google's Connected Apps asks for them). Every
 * change is saved as a new version, but a track keeps only its newest 500 (auth/limits.ts versionsPerProject), so a
 * tool that saves a version of an existing track may delete its oldest one: those are destructive. share_song reaches
 * the open web. */
type Hints = { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint: boolean };
const READ: Hints = { readOnlyHint: true, openWorldHint: false };
const WRITE: Hints = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const SAVES_VERSION: Hints = { ...WRITE, destructiveHint: true };
export const TOOL_HINTS: Record<string, Hints> = {
  get_song: READ, list_songs: READ, list_sounds: READ, check_code: READ, guide: READ, get_job: READ,
  make_song: WRITE, export_audio: WRITE, get_loop: WRITE, get_parts: WRITE, make_set: WRITE,
  change_song: SAVES_VERSION, write_song: SAVES_VERSION, restore_version: SAVES_VERSION,
  // sharing again updates the same public link
  share_song: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
};

const wait = z.number().min(0).max(55).optional().describe('Seconds to wait for the result before answering with a job to poll (default 40).');
const songId = z.string().min(1).max(200).describe('The track\'s id (from list_songs or an earlier result).');

/** One MCP server for one caller (stateless: built for each request). No caller: only OPEN_TOOLS run, the rest throw. */
export function mcpServer(s: AgentService, caller: Caller | null): McpServer {
  /** The signed-in person: every private tool reads its caller here, so none can run without one. */
  const me = (): Caller => { if (!caller) throw new Error('This tool needs sign-in.'); return caller; };
  const server = new McpServer({ name: 'shawarma', title: 'Shawarma', version: '1.0.0', websiteUrl: 'https://shawarma.example/developers' }, { instructions: SERVER_INSTRUCTIONS });
  const done = (summary: string, data: unknown) => ({ content: [{ type: 'text' as const, text: summary }, { type: 'text' as const, text: JSON.stringify(data, null, 2) }] });
  const failed = (e: unknown) => {
    if (!(e instanceof ApiError)) throw e;
    return { isError: true, content: [{ type: 'text' as const, text: e.message }, { type: 'text' as const, text: JSON.stringify(errorBody(e), null, 2) }] };
  };
  type Job = Awaited<ReturnType<AgentService['getJob']>>['job'];
  const jobResult = (job: Job, said: (r: any) => string) => {
    if (job.status === 'done') return done(said((job as { result: unknown }).result), { ...(job as { result: object }).result, job });
    if (job.status === 'failed') {
      const err = (job as { error: { message: string; code: string } }).error;
      const reply = (job as { result?: { reply?: string } }).result?.reply;
      return { isError: true, content: [{ type: 'text' as const, text: `${err.message}${reply ? ` Shawarma said: "${reply}"` : ''}` }, { type: 'text' as const, text: JSON.stringify({ error: err.message, code: err.code, job }, null, 2) }] };
    }
    return done(`Still working (job ${job.id}, ${job.status}). Call get_job with job_id "${job.id}" in about ${(job as { retry_after_sec?: number }).retry_after_sec ?? 3} seconds.`, { job });
  };
  const tool = <A extends z.ZodRawShape>(name: string, title: string, description: string, input: A, readOnly: boolean, fn: (a: z.infer<z.ZodObject<A>>) => Promise<ReturnType<typeof done>>) => {
    const hints = TOOL_HINTS[name];
    if (!hints || hints.readOnlyHint !== readOnly) throw new Error(`tool ${name}: its hints in TOOL_HINTS are missing or disagree`);
    const open = OPEN_TOOLS.has(name);
    const scope = TOOL_SCOPES[name];
    const oauth = { type: 'oauth2', scopes: scope ? [scope] : [] };
    const says = open ? 'No sign-in needed.' : /Needs Shawarma Pro/.test(description) ? 'Needs sign-in.' : 'Needs sign-in (a free account works).';
    return server.registerTool(name, {
      title, description: `${description} ${says}`, inputSchema: input, annotations: { title, ...hints },
      // how ChatGPT learns which tools need the person (developers.openai.com/apps-sdk/build/auth); others ignore it
      _meta: { securitySchemes: open ? [{ type: 'noauth' }, oauth] : [oauth] },
    }, (async (a: any) => {
      if (!open) me();
      try { return await fn(a); } catch (e) { return failed(e); }
    }) as any);
  };
  const songSaid = (r: { song: { name: string; id: string }; version: { n: number }; reply?: string }) =>
    `"${r.song.name}" (track id ${r.song.id}), version ${r.version.n}.${r.reply ? ` Shawarma says: ${r.reply}` : ''}`;

  tool('make_song', 'Make a track', 'Have Shawarma write a new track from a description: style, mood, instruments, tempo, length. Saves it as a new track and returns its id, code and Shawarma\'s note. Needs Shawarma Pro: it counts toward the person\'s monthly chat use (Free accounts only get a few free tries). To compose without AI cost, write the code yourself with write_song.',
    { description: z.string().min(3).max(2000).describe('What the track should be, in words: "a calm 20-second intro for a podcast, soft piano and light drums".'), title: z.string().max(100).optional().describe('The track\'s name (default: from the description).'), length_seconds: z.number().min(5).max(600).optional().describe('About how long the track should be, in seconds.'), wait_seconds: wait },
    false, async (a) => jobResult(await s.makeSong(me(), { ...a, wait: a.wait_seconds }), (r) => `Made ${songSaid(r)}`));
  tool('change_song', 'Change a track', 'Ask Shawarma to change an existing track ("make the drums heavier", "add a breakdown after the second chorus"). It changes only what was asked and saves a new version. Needs Shawarma Pro: it counts toward the person\'s monthly chat use (Free accounts only get a few free tries).',
    { song_id: songId, request: z.string().min(2).max(4000).describe('What to change, in words.'), wait_seconds: wait },
    false, async (a) => jobResult(await s.changeSong(me(), a.song_id, { request: a.request, wait: a.wait_seconds }), (r) => `Changed ${songSaid(r)}${r.changes?.length ? ` Changes: ${r.changes.join('; ')}.` : ''}`));
  tool('get_song', 'Get a track', 'A track\'s name, music code, newest versions and share link.',
    { song_id: songId }, true, async (a) => { const r = await s.getSong(me(), a.song_id); return done(`"${r.song.name}", ${r.song.versions_count} versions.`, r); });
  tool('list_songs', 'List tracks', 'The person\'s tracks, newest first, with their ids.',
    {}, true, async () => { const r = await s.listSongs(me()); return done(`${r.songs.length} tracks.`, r); });
  tool('restore_version', 'Restore a version', 'Make an earlier version of a track the newest one again (it is saved as a new version; a track keeps its newest 500 versions). Version ids come from get_song.',
    { song_id: songId, version_id: z.string().min(1).max(100).describe('The version\'s id, from get_song.') }, false,
    async (a) => { const r = await s.restoreVersion(me(), a.song_id, a.version_id); return done(`Restored: "${r.song.name}" is now version ${r.version.n}.`, r); });
  tool('share_song', 'Share a track', 'Make a public page for a track (shawarma.example/s/...) that anyone with the link can play without signing in. Only when the person asks to share. Sharing again updates the same link to the newest version. The first time, the account needs a nickname to show on the page.',
    { song_id: songId, nickname: z.string().min(2).max(24).optional().describe('The name shown as the maker, only needed the first time an account shares.') }, false,
    async (a) => { const r = await s.share(me(), a.song_id, a); return done(`Shared: ${r.share.url}`, r); });
  tool('export_audio', 'Download audio', 'Make an MP3 or WAV file of a track (its newest version, or the one given) and return a download link. With length_seconds the file has exactly that length and ends on one last chord. Free has 3 MP3s a month, counted together with the app; WAV and more downloads need Shawarma Pro.',
    { song_id: songId, format: z.enum(['mp3', 'wav']).optional().describe('mp3 (default) or wav.'), version_id: z.string().max(100).optional().describe('A version to render (default: the newest).'), length_seconds: z.number().min(MIN_FIT_SEC).max(MAX_FIT_SEC).optional().describe('Make the file exactly this long, with a real ending: 15, 30, 60, 90 or any length in between. The track itself stays as it is.'), wait_seconds: wait }, false,
    async (a) => jobResult(await s.exportAudio(me(), a.song_id, { format: a.format, version_id: a.version_id, length_seconds: a.length_seconds, wait: a.wait_seconds }), (r) => `The ${r.audio.format.toUpperCase()} is ready: ${r.audio.url}`));
  type Files = { status: string; step?: number; steps?: number; song_id: string };
  const gameSaid = (r: Files, name: string, ready: string) => done(r.status === 'done' ? ready : `Still making the files (${r.step} of ${r.steps} steps). Call ${name} again with song_id "${r.song_id}" in about 10 seconds.`, r);
  tool('get_loop', 'Get a repeating file', 'Files of a track for a game engine: whole bars that repeat with no gap, with the repeat points written in the WAV and OGG, an intro that leads in, the tempo and key, a script for Godot and one for Unity, a tempo sheet (CSV) for FMOD and Wwise, credits, a rights certificate, and AI-disclosure text for Steam and itch.io. File names start with the track\'s name, so take each address from the answer. The addresses need the same key or connection. Needs Shawarma Pro. No AI use is spent.',
    { song_id: songId, wait_seconds: wait }, false,
    async (a) => { const r = await s.getLoop(me(), a.song_id, a.wait_seconds); return gameSaid(r, 'get_loop', 'The files are ready. "music" repeats with no gap; play "intro" once before it. "engines" has the Godot and Unity scripts: they need the whole zip, unpacked with its folders. "certificate" says where this track may be used; "badge" is optional.'); });
  tool('get_parts', 'Get layers and short sounds', 'A track as three layers that play together: calm, tense and fight. They have the same length and never clip together, so a game changes the mood with their volumes. Also win, lose, pickup and levelup sounds in the track\'s key, and a small web player and scripts for Godot and Unity that do it all on the bar line. Needs Shawarma Pro. No AI use is spent.',
    { song_id: songId, wait_seconds: wait }, false,
    async (a) => { const r = await s.getParts(me(), a.song_id, a.wait_seconds); return gameSaid(r, 'get_parts', 'note' in r ? r.note : ''); });
  tool('make_set', 'Make a game set', 'Music for a whole game in one key and speed: menu, level, boss, win and lose. Give song_id to make the set from a track that is there, or code for a track you wrote with one scene per section (see guide). Or give theme_from: a new track whose scenes all play the melody of that track, each in another speed, mode, register and instrument. None of these spends AI use. Give description and Shawarma composes it, which counts toward the person\'s monthly chat use; then call make_set again with the new track\'s song_id for the files. Needs Shawarma Pro.',
    {
      song_id: z.string().min(1).max(200).optional().describe('Make the set from this track.'), code: z.string().min(1).max(100_000).optional().describe('A track you wrote: one arrange() whose sections end with comments like // scene: Menu - calm.'),
      theme_from: z.string().min(1).max(200).optional().describe('The id of a track whose melody every scene of the new set shares.'), theme_scene: z.string().max(60).optional().describe('With theme_from: the scene of that track the melody comes from (default: its first).'),
      title: z.string().max(100).optional().describe('The new track\'s name (with code, theme_from or description).'), description: z.string().min(3).max(1200).optional().describe('The game and its mood, in words: "a pixel dungeon game, dark but playful".'),
      scenes: z.array(z.string().max(40)).max(8).optional().describe('With description or theme_from: the scenes to write (default Menu, Level, Boss, Win, Lose).'), wait_seconds: wait,
    }, false,
    async (a) => {
      const r = await s.makeSet(me(), { ...a, wait: a.wait_seconds });
      return 'job' in r ? jobResult(r.job, (x) => `Composed ${songSaid(x)} Call make_set with song_id "${x.song.id}" for the files.`) : gameSaid(r.files, 'make_set', 'The set is ready: "music" has one file for each scene.');
    });
  tool('list_sounds', 'List sounds', 'The sounds Shawarma music code can use: many Arabic sounds first (darbuka, riq, oud, ney, and maqam scales), then drums and drum machines, synths, other recorded instruments (bongos, congas, sung voices and more) and general MIDI instruments. Give a query to search all sound names.',
    { query: z.string().max(60).optional().describe('A part of a sound name to search for, for example "guitar".') }, true,
    async (a) => { const r = await s.sounds(caller, a.query); return done(`${r.groups.length} groups of sounds${r.matches ? `, ${r.matches.length} matching "${a.query}"` : ''}.`, r); });
  tool('write_song', 'Write a track', 'Save music code you wrote yourself, as a new track (give a title) or as a new version of one (give song_id). Shawarma checks the code first and refuses code that does not play. No AI cost; works on the Free plan (with a daily limit). Read guide first; test with check_code.',
    { code: z.string().min(1).max(100_000).describe('The whole track as Shawarma music code.'), title: z.string().max(100).optional().describe('A new track\'s name.'), song_id: z.string().max(200).optional().describe('Change this track instead of making a new one.'), message: z.string().max(200).optional().describe('What changed, for the version list.') }, false,
    async (a) => { const r = await s.writeSong(me(), a); return done(`${r.created ? 'Saved the new track' : 'Saved'} ${songSaid(r)}`, r); });
  tool('check_code', 'Check code', 'Check music code without saving it: whether it plays, the error if not, notes, the sounds it uses and how long it is.',
    { code: z.string().min(1).max(100_000).describe('Shawarma music code to check.') }, true,
    async (a) => { const r = await s.checkCode(caller, a.code); return done(r.ok ? `It plays.${r.duration_sec ? ` About ${Math.round(r.duration_sec)} seconds.` : ''}` : r.unknown_sounds.length && !r.error ? `It runs, but these sounds do not exist: ${r.unknown_sounds.join(', ')}. Pick sounds from list_sounds.` : `It does not play: ${r.error}`, r); });
  tool('guide', 'Music code guide', 'A short guide to writing Shawarma music code: the shape of a track, tempo and length, the rules that avoid errors, the notation, effects, sounds and maqam scales. Read it before write_song.',
    {}, true, async () => { const r = s.guide(caller); return { content: [{ type: 'text' as const, text: r.text }] }; });
  tool('get_job', 'Get a job', 'The state of a long request (make_song, change_song, export_audio) that answered with a job: queued, running, done (with the result) or failed (with why). Can wait for it.',
    { job_id: z.string().min(1).max(64).describe('The job\'s id.'), wait_seconds: wait }, true,
    async (a) => jobResult((await s.getJob(me(), a.job_id, a.wait_seconds ?? 20)).job, (r) => (r?.audio ? `The audio is ready: ${r.audio.url}` : r?.song ? `Done: ${songSaid(r)}` : 'Done.')));
  return server;
}

/** Counts `extra` more requests for the caller's key or connection (and person); the seconds to wait when over, else 0. */
async function batchLimit(deps: DoorDeps, caller: Caller, extra: number): Promise<number> {
  for (let i = 0; i < extra; i++) {
    for (const [key, rule] of [[`apiCredential:${caller.credential.id}`, deps.rate], [`apiUser:${caller.user.id}`, deps.userRate ?? null]] as const) {
      if (!rule) continue;
      const hit = await hitRate(deps.db, key, rule);
      if (!hit.ok) return hit.retryAfterSec;
    }
  }
  return 0;
}

const tooManyMessages = (c: Context) => c.json({ jsonrpc: '2.0', error: { code: -32600, message: `Invalid request: send at most ${MAX_BATCH} messages in one batch.` }, id: null }, 400);

export function registerMcp(app: Hono<AgentEnv>, deps: DoorDeps): void {
  const { publicUrl } = deps;
  common(app, '/mcp', publicUrl);
  const signedIn = bearerAuth({ db: deps.db, publicUrl, door: '/mcp', rate: deps.rate, userRate: deps.userRate ?? null });
  const run = async (c: Context, caller: Caller | null, body: unknown) => {
    const server = mcpServer(deps.service, caller);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw, { parsedBody: body });
    } finally {
      void server.close().catch(() => {});
    }
  };
  // no Authorization header at all: the open messages (openDoor.ts) are answered here; anything else goes on to
  // bearerAuth, whose 401 starts the sign-in
  app.use('/mcp', async (c, next) => {
    if (c.req.method === 'OPTIONS' || c.req.header('authorization') !== undefined) return signedIn(c, next);
    if (c.req.method !== 'POST') return signsInFirst(c) ? signedIn(c, next) : next();
    const body: unknown = await c.req.json().catch(() => null);
    const probe = isDiscoverProbe(body);
    if (!(probe || isOpenBody(body)) || signsInFirst(c, body)) return signedIn(c, next);
    if (Array.isArray(body) && body.length > MAX_BATCH) return tooManyMessages(c);
    const over = deps.openRates ? await openLimit(c, deps.db, deps.openRates, body) : 0;
    if (over) {
      c.header('Retry-After', String(over));
      return c.json({ error: `Too many requests without signing in. Wait ${over} seconds and try again, or connect with a key or a sign-in.`, code: 'rate_limited', retry_after_sec: over }, 429);
    }
    return probe ? c.json(noDiscover(body)) : run(c, null, body);
  });
  app.all('/mcp', async (c) => {
    if (c.req.method === 'OPTIONS') return c.body(null, 204);
    // stateless: no server-to-client stream and no sessions to end
    if (c.req.method !== 'POST') {
      c.header('Allow', 'POST');
      return c.json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: send JSON-RPC with POST.' }, id: null }, 405);
    }
    let body: unknown;
    try { body = await c.req.json(); } catch { return c.json({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }, 400); }
    const caller = c.get('caller');
    if (Array.isArray(body)) {
      if (body.length > MAX_BATCH) return tooManyMessages(c);
      // bearerAuth counted the request once; every further message in the batch counts too
      const over = await batchLimit(deps, caller, body.length - 1);
      if (over) {
        c.header('Retry-After', String(over));
        return c.json({ error: `Too many requests with this ${caller.credential.kind === 'key' ? 'key' : 'connection'}. Wait ${over} seconds and try again.`, code: 'rate_limited', retry_after_sec: over }, 429);
      }
    }
    for (const m of Array.isArray(body) ? body : [body]) {
      const msg = m as { method?: string; params?: { name?: string } };
      if (msg?.method !== 'tools/call') continue;
      const scope = TOOL_SCOPES[msg.params?.name ?? ''];
      if (scope) {
        const refused = scopeRefusal(c, publicUrl, '/mcp', caller, scope);
        if (refused) return refused;
      }
    }
    return run(c, caller, body);
  });
}
