// The game files for agents: get_loop, get_parts and make_set (/mcp), and the same on /v1. All three read one pack
// (render/gamePack.ts) of the track's newest version, so a second call after the first costs nothing. No model runs
// for them, but for make_set with a description, which is Shawarma composing (make_song's own path and limits).
import type { Readable } from 'node:stream';
import { badgeFile, engineFile, findScenes, gameScenes, type NoteRow, parseProgram, roleOf, SET_ROLES, themeSet, tuneRange } from '@shawarma/shared';
import { inspect, queryNotes } from '../check/client';
import { boardRequest } from '../ai/prompt';
import { openZipMember } from '../files/zipWriter';
import { gameFilesLimit } from '../http/gameGate';
import type { ProjectStore } from '../projects/store';
import type { Db } from '../db';
import '../render/gamePack';
import { PackError, packView, partsPackAvailable, requestPack, type PackManifest } from '../render/partsPack';
import type { Caller } from './credentials';
import { ApiError } from './service';

export const SET_SCENES = ['Menu', 'Level', 'Boss', 'Win', 'Lose'];
const POLL_MS = 1000;
/** A pack that failed this recently is reported, not started again: the agent is asking what became of it. */
const JUST_FAILED_MS = 5 * 60_000;

export interface GameToolDeps {
  db: Db; store: ProjectStore; publicUrl: string; now(): Date;
  need(c: Caller): void;
  /** The person's own limit on exports (the app's). */
  spend(c: Caller): Promise<void>;
  mapped<T>(fn: () => Promise<T>): Promise<T>;
  writeSong(c: Caller, b: { title?: unknown; code?: unknown }): Promise<{ song: { id: string } }>;
  waitSec(wait: unknown): number;
  /** A track's newest code and its name. */
  read(c: Caller, slug: string): Promise<{ name: string; code: string }>;
  /** The check service (tests give their own). */
  check?: { inspect: typeof inspect; queryNotes: typeof queryNotes };
}
export type GameJob = { status: 'working'; song_id: string; step: number; steps: number; retry_after_sec: number };
export type GameDone = ReturnType<typeof viewOf>;

const viewOf = (publicUrl: string, slug: string, m: PackManifest, bytes: number) => {
  const g = m.game!;
  const at = `${publicUrl}/v1/songs/${encodeURIComponent(slug)}/game-files`;
  const url = (file: string) => (m.files.some((f) => f.file === file) ? `${at}/${file.split('/').map(encodeURIComponent).join('/')}` : undefined);
  const sound = (file: string) => ({ wav: url(`${file}.wav`), ogg: url(`${file}.ogg`) });
  // a pack from before the files were named after the track has the plain names
  const inZip = (folder: string, piece: string) => (g.stem ? engineFile(folder, g.stem, piece) : `${folder}/${piece}`);
  const both = g.stem ? inZip('music', 'intro_and_loop') : 'music/intro-and-loop';
  return {
    status: 'done' as const, song_id: slug, bpm: g.bpm, key: g.key, beats_per_bar: 4, sample_rate: m.sampleRate,
    zip: { url: `${at}.zip`, bytes },
    music: g.tracks.map((t) => ({ name: t.name, title: t.title, bars: t.bars, seconds: t.seconds, frames: t.frames, repeats: !t.once, ...sound(t.file ?? `music/${t.name}`) })),
    intro: g.intro ? { ...g.intro, ...sound(inZip('music', 'intro')), intro_and_loop_ogg: url(`${both}.ogg`) } : null,
    layers: g.layers ? ['calm', 'tense', 'fight'].map((name) => ({ name, ...sound(inZip('layers', name)) })) : null,
    stingers: ['win', 'lose', 'pickup', 'levelup'].map((name) => ({ name, ...sound(inZip('stingers', name)) })),
    engines: { list: url('track.json'), godot: url('godot/shawarma_music.gd'), unity: url('unity/ShawarmaMusic.cs'), tempo_sheet: url('tempo-sheet.csv') },
    web: { player: url('web/shawarma-player.js'), list: url('web/track.json'), example: url('web/example.html') },
    texts: { read_me: url('read-me.txt'), credits: url('credits.txt'), ai_disclosure: url('ai-disclosure.txt') },
    certificate: m.certificate ? { ...m.certificate, file: url('certificate.txt') } : null,
    badge: { light: url(`badge/${badgeFile('light')}`), dark: url(`badge/${badgeFile('dark')}`), read_me: url('badge/read-me.txt') },
  };
};

export function gameTools(d: GameToolDeps) {
  /** The track's game files: made if they are not there, waited for up to `wait` seconds. */
  async function files(c: Caller, slug: string, wait?: unknown): Promise<GameDone | GameJob> {
    d.need(c);
    const owner = c.user.id;
    if (!partsPackAvailable()) throw new ApiError(503, 'export_unavailable', 'Game files are not available right now. Try again later.', {}, 60);
    let view = await d.mapped(() => packView(owner, slug, 'game'));
    const p = view.pack;
    const failed = p?.status === 'failed' && p.current && Date.now() - Date.parse(p.createdAt) < JUST_FAILED_MS;
    if (!failed && !(p?.current && p.status === 'done')) {
      try {
        if (!(p?.current && p.status !== 'failed')) await d.spend(c);
        view = await d.mapped(() => requestPack(owner, slug, 'game'));
      } catch (e) {
        if (!(e instanceof PackError)) throw e;
        throw new ApiError(e.status, e.code === 'pack_busy' || e.code === 'pack_queue' ? 'busy' : e.code, e.message, {}, e.status === 409 ? 30 : undefined);
      }
    }
    const until = Date.now() + d.waitSec(wait) * 1000;
    while (view.pack && view.pack.status !== 'done' && view.pack.status !== 'failed' && Date.now() < until) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      view = await d.mapped(() => packView(owner, slug, 'game'));
    }
    const now = view.pack;
    if (!now) throw new ApiError(404, 'gone', 'The files are gone (deleted or expired). Ask for them again.');
    if (now.status === 'failed') throw new ApiError(422, 'export_failed', now.error ?? 'The game files could not be made.');
    if (now.status !== 'done') return { status: 'working', song_id: slug, step: now.step, steps: now.steps, retry_after_sec: 10 };
    return viewOf(d.publicUrl, slug, now.manifest!, now.bytes!);
  }

  /** A new track whose scenes all play the melody of `slug`, by rule (shared themeSet.ts): no AI. */
  async function themed(c: Caller, slug: string, scene: string | undefined, names: string[], title: unknown): Promise<{ song: { id: string } }> {
    const ask = d.check ?? { inspect, queryNotes };
    const from = await d.read(c, slug);
    const at = tuneRange(from.code, scene);
    if (!at) throw new ApiError(422, 'no_scene', `That track has no scene called "${String(scene).slice(0, 40)}". Its scenes: ${findScenes(from.code).map((s) => s.name).join(', ') || 'none'}.`);
    const who = { user: c.user.id };
    const map = (await ask.inspect(from.code, who)).map;
    // a track shorter than the 32 bars looked at is read once through
    const to = map ? Math.min(at.to, Math.max(at.from + 1, Math.ceil(map.totalCycles))) : at.to;
    const n = await ask.queryNotes(from.code, at.from, to, who);
    const set = themeSet({ code: from.code, rows: n.notes as NoteRow[], from: at.from, to, cps: at.cps ?? n.cps, title: `${from.name}: one theme`, ...(names.length >= 2 ? { scenes: names.map((name) => ({ name, role: roleOf(name) })) } : { scenes: SET_ROLES }) });
    if (!set.ok) throw new ApiError(422, 'no_tune', 'No melody was found in that track to build the set on. Choose a track (or a scene, with theme_scene) where one instrument plays a melody.');
    return d.writeSong(c, { code: set.code, title: typeof title === 'string' && title.trim() ? title : `${from.name} game set`.slice(0, 100) });
  }

  return {
    files,
    async getLoop(c: Caller, slug: string, wait?: unknown) {
      const r = await files(c, slug, wait);
      if (r.status !== 'done') return r;
      const { layers: _l, stingers: _s, web: _w, ...rest } = r;
      return rest;
    },
    async getParts(c: Caller, slug: string, wait?: unknown) {
      const r = await files(c, slug, wait);
      if (r.status !== 'done') return r;
      const { music, intro: _i, ...rest } = r;
      const note = r.layers
        ? 'Start the three layers at the same moment and keep them running. Calm always plays; turn tense up, then fight. All three together do not clip.'
        : music.length > 1 ? 'This track has scenes, so there are no layers: change between the files in get_loop or make_set.'
          : 'This track has too few parts for three levels. Add parts (a pad, a bass, drums with light and heavy hits) with write_song or change_song, then ask again.';
      return { ...rest, note };
    },
    /** `song_id`: the set of a track that is there. `code`: a track the agent wrote, with scenes. Else the words to compose from. */
    async makeSet(c: Caller, b: { song_id?: unknown; theme_from?: unknown; theme_scene?: unknown; code?: unknown; title?: unknown; description?: unknown; scenes?: unknown; wait?: unknown }): Promise<GameDone | GameJob | { compose: string }> {
      d.need(c);
      const given = (['song_id', 'theme_from', 'code', 'description'] as const).filter((k) => typeof b[k] === 'string' && (b[k] as string).trim());
      if (given.length !== 1) throw new ApiError(400, 'bad_request', 'Give one of these: "song_id" (a track that is there), "theme_from" (a track whose melody the whole new set shares), "code" (a track you wrote, with scenes) or "description" (Shawarma composes it).');
      // a track that is there: its own gate (a game pass can cover it)
      if (given[0] === 'song_id') return files(c, b.song_id as string, b.wait);
      // asked before anything is written or composed: nothing is spent on a set this account cannot have
      const refused = await gameFilesLimit(d.db, c.user.id, d.now());
      if (refused) throw new ApiError(402, refused.code, `${refused.error} write_song and share_song work on Free.`);
      const names = Array.isArray(b.scenes) ? b.scenes.filter((s): s is string => typeof s === 'string').map((s) => s.replace(/[^\p{L}\p{N} '-]/gu, ' ').trim().slice(0, 40)).filter(Boolean).slice(0, 8) : [];
      if (given[0] === 'theme_from') {
        const { song } = await themed(c, b.theme_from as string, typeof b.theme_scene === 'string' ? b.theme_scene : undefined, names, b.title);
        return files(c, song.id, b.wait);
      }
      if (given[0] === 'code') {
        const code = b.code as string;
        if (parseProgram(code) && gameScenes(code).length < 2) throw new ApiError(422, 'no_scenes', 'This code has no scenes. End it with one arrange() where each section has a comment: [8, menu], // scene: Menu - calm. The guide has an example.');
        const { song } = await d.writeSong(c, { code, title: b.title });
        return files(c, song.id, b.wait);
      }
      const list = names.length >= 2 ? names : SET_SCENES;
      return { compose: `Music for a game: ${(b.description as string).trim().slice(0, 1200)}\nWin and Lose are short and play once: 2 bars, with an ending.\n${boardRequest(list.join(', '))}` };
    },
    /** One file of the pack, or the zip itself (`name` null), for a Bearer caller. */
    async file(c: Caller, slug: string, name: string | null): Promise<{ bytes: number; stream: Readable | null; path: string; name: string }> {
      d.need(c);
      const { pack } = await d.mapped(() => packView(c.user.id, slug, 'game'));
      if (pack?.status !== 'done' || !pack.file) throw new ApiError(404, 'not_found', 'There are no game files of this track yet. Ask for them first.');
      const at = await d.store.exportPath(c.user.id, slug, pack.file);
      if (name === null) return { bytes: pack.bytes!, stream: null, path: at, name: pack.file };
      const m = await openZipMember(at, name);
      if (!m) throw new ApiError(404, 'not_found', 'There is no file with that name in the game files.');
      return { ...m, path: at, name: name.split('/').at(-1)! };
    },
  };
}
