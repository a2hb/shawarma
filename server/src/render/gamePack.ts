// The game files ("For games" in Downloads): one zip that a game engine or a web page can use as it is (the plain
// rules: shared/gameFiles.ts and shared/layers.ts). It is a second kind of pack on the parts pack's own rails
// (partsPack.ts: the queue, the caps, the room checks, the zip in the track's downloads); this file is its runs.
//
//   run 0      the check, the notes of each part in the bars that repeat, and from them the plan: what gets rendered
//   runs 1..n  one render each. A loop is rendered twice over and the second time kept, so its start carries its own
//              end's ringing and the join is like any other place in it. The files wait as raw float32
//   last run   one gain for everything, so the levels between the files stay as the track has them; then WAV, OGG
//              and MP3, the engines' helpers and track.json, the tempo sheet, the text files, and the zip
//
// The set (menu, level, boss, win, lose): a track with scenes gives a file per scene; any other track gives its layers
// added up, and win and lose are its short sounds.
//
// No model is called: everything here is rules and renders.
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  asSceneOpens, dbToGain, disclosureText, gameCreditsText, gameScenes, gameZipName, keyName, levelGainDb, LIMIT_CEILING_DB, loopFrames, loopOf, LoudnessMeter,
  partLanes, pickIntro, pickLoop, PACK_FALLBACK_CYCLES, readMeText, soundCreditsNeeded, startFrom, trackKey,
  leadSound, STINGER_PLAY, STINGER_SLOT, stingerBeat, STINGERS, stingersCode,
  LAYERS, layerCode, PACK_MAX_PARTS, partFacts, planLayers, soloCode, songParts,
  BEATS_PER_BAR, engineFile, enginePieces, engineStem, tempoSheet, type EngineList, type TempoRow,
  type GameSheet, type GameTrack, type LayerPlan, type NoteRow, type StageList, type TrackKey,
} from '@shawarma/shared';
import { log } from '../log';
import { addUp, fadeEdges, joined, leadInto, padded, peakOf, readPcm, sizedTo, toMp3, toOgg, wav16, type Loop } from './gameAudio';
import { badgeFiles, helperFiles, playerFiles } from './gamePlayer';
import { addPackRecipe, checkTrack, ensureRoom, finishZip, packCertificate, PackRefused, SAMPLE_RATE, SILENT_PEAK, trackNotes, type PackRecipe, type PackRun } from './partsPack';

export const GAME_JOB = 'game_pack';
/** The most renders one pack asks for (scenes: 12). */
const MOST = 16;
/** Samples of the loop's own sound around it in the web player's MP3s. */
export const WEB_PAD = 4800;

/** Counts up when the zip's files change: a zip made before that is offered again (partsPack.ts `fresh`). 2: engine helpers and safe names. */
export const GAME_FORMAT = 2;

export interface GameManifest {
  /** None: made before the files were named after the track. */
  format?: number;
  /** What every file name starts with ("tavern_night"). */
  stem?: string;
  bpm: number; key: string | null;
  tracks: { name: string; title: string; /** Its place in the zip, with no ending. */ file?: string; bars: number; seconds: number; frames: number; once: boolean }[];
  intro: { bars: number; seconds: number } | null;
  layers: boolean; stingers: boolean;
}

interface Item { id: string; what: 'loop' | 'intro' | 'scene' | 'layer' | 'stingers'; start: number; cycles: number }
interface GameState { items: Item[]; tracks: GameTrack[]; key: TrackKey | null; intro: { cycles: number; own: boolean } | null; layers: LayerPlan | null; lead: string }

const WORDS = {
  unavailable: 'The game files are not available here.',
  unsaved: 'Save the track first, then ask for its game files.',
  busy: 'Your game files are in the works. Wait for them, then ask again.',
  daily: (n: number) => `You made game files ${n} times in the last 24 hours, the most for one day. Ask again later.`,
  queue: 'Many game files are being made right now. Ask again in a few minutes.',
  stopped: 'The game files stopped before they were ready. Ask for them again.',
  cancelled: 'You stopped these game files.',
  proCode: 'pro_game',
  space: 'There is not enough room on our server for game files right now. Ask for them again in a few minutes.',
  gone: 'The track was deleted, so its game files were not made.',
  pro: 'The game files are part of Pro.',
  slow: 'The game files took too long to make, so we stopped them. Ask for them again.',
  trouble: 'The game files did not work because of a problem on our side. Ask for them again in a few minutes.',
};

/** Run 0: what to render. */
async function planRun(r: PackRun): Promise<void> {
  const { d, row, state, dir } = r;
  await ensureRoom(d, dir, WORDS);
  const song = await (d.check ?? checkTrack)(row.code, row.owner_id);
  if (song.error) throw new PackRefused(song.error, 'pack_song');
  const ask = async (code: string, from: number, to: number): Promise<{ cps: number; notes: NoteRow[] }> => (d.notes ?? trackNotes)(code, from, to, row.owner_id);
  const first = await ask(row.code, 0, 1);
  const cps = song.map?.cps ?? first.cps;
  const scenes = gameScenes(row.code);
  const game: GameState = { items: [], tracks: [], key: null, intro: null, layers: null, lead: 'triangle' };
  if (scenes.length) {
    for (const [i, s] of scenes.entries()) {
      // a long scene gives its first bars, as every loop does
      const { cycles } = pickLoop({ cps: s.cps ?? cps, sections: [{ index: 0, startCycle: 0, cycles: s.cycles }] } as never, [], [], { cps: s.cps ?? cps });
      game.tracks.push({ ...s, cycles });
      game.items.push({ id: `scene-${i}`, what: 'scene', start: s.start, cycles });
    }
    const last = scenes[scenes.length - 1];
    const { notes } = await ask(row.code, 0, last.start + last.cycles);
    game.key = trackKey(row.code, notes);
    game.lead = leadSound(notes);
  } else {
    const total = song.map?.totalCycles;
    const whole = typeof total === 'number' && Number.isFinite(total) && total > 0 ? total : PACK_FALLBACK_CYCLES;
    const loop = pickLoop(song.map, partLanes(row.code).plays, song.counts, { cps, fallbackCycles: whole });
    game.tracks.push({ name: 'loop', title: row.plan.name, start: loop.startCycle, cycles: loop.cycles, once: false });
    game.items.push({ id: 'loop', what: 'loop', start: loop.startCycle, cycles: loop.cycles });
    const intro = pickIntro(loop.startCycle, loop.cycles, cps);
    game.intro = { cycles: intro.cycles, own: intro.own };
    if (!intro.own) game.items.push({ id: 'intro', what: 'intro', start: intro.start, cycles: intro.cycles });
    const end = loop.startCycle + loop.cycles;
    const { notes } = await ask(row.code, loop.startCycle, end);
    game.key = trackKey(row.code, notes);
    game.lead = leadSound(notes);
    const parts = songParts(row.code);
    if (parts.length <= PACK_MAX_PARTS) {
      const facts = [];
      for (const p of parts) { const f = partFacts(p, (await ask(soloCode(row.code, p.id), loop.startCycle, end)).notes, loop.cycles); if (f) facts.push(f); }
      game.layers = planLayers(facts);
    }
    if (game.layers) for (const l of LAYERS) game.items.push({ id: l, what: 'layer', start: loop.startCycle, cycles: loop.cycles });
  }
  game.items.push({ id: 'stingers', what: 'stingers', start: 0, cycles: STINGERS.length });
  Object.assign(state, { cps, sampleRate: SAMPLE_RATE, sounds: song.sounds.slice(0, 500), startedAt: Date.now(), game });
  row.steps = game.items.length + 2;
}

const sceneTrack = (game: GameState, item: Item) => (item.what === 'scene' ? game.tracks[Number(item.id.slice('scene-'.length))] : null);
/** The bars a second one render is made at: a scene may have its own. */
const cpsOf = (game: GameState, item: Item, cps: number) => sceneTrack(game, item)?.cps ?? cps;

const pcmFile = (r: PackRun, id: string) => path.join(r.dir, `${id}.f32`);

/** One render. */
async function renderItem(r: PackRun, item: Item): Promise<void> {
  const { row, state } = r;
  const cps = state.cps!;
  const game = state.game as GameState;
  if (item.what === 'stingers') {
    const slot = stingerBeat(cps) * STINGER_SLOT;
    // the lead may be a sound only this person has, or one that failed: a plain wave always plays
    for (const sound of new Set([game.lead, 'triangle'])) {
      const got = await r.render(stingersCode(game.key, sound, stingerBeat(cps)), { cycles: item.cycles, maxSeconds: slot * item.cycles + 1, file: pcmFile(r, item.id) });
      if (!got.summary.missing.length && got.peak > SILENT_PEAK) return;
    }
    throw new Error('the short sounds are silent');
  }
  const own = cpsOf(game, item, cps);
  const frames = loopFrames(item.cycles, own, SAMPLE_RATE);
  const once = item.what === 'intro' || Boolean(sceneTrack(game, item)?.once);
  const cycles = (once ? 1 : 2) * item.cycles + 0.25;
  const source = item.what === 'layer' ? layerCode(row.code, game.layers!, item.id as (typeof LAYERS)[number]) : item.what === 'scene' ? asSceneOpens(row.code, sceneTrack(game, item)!) : row.code;
  const code = once ? startFrom(source, item.start) : loopOf(source, item.start, item.cycles);
  const file = pcmFile(r, item.id);
  const got = await r.render(code, { cycles, maxSeconds: cycles / own + 1, file, skipFrames: once ? 0 : frames, takeFrames: frames });
  if (got.summary.missing.length) throw new PackRefused(`These sounds are not available on Shawarma: ${got.summary.missing.join(', ')}. Use other sounds, then ask again.`, 'pack_song');
  if (item.what === 'loop' && !(got.peak > SILENT_PEAK)) throw new PackRefused('The part of the track that repeats is silent, so there are no game files to make.', 'pack_song');
  r.sized(item.id, got.frames * 8);
}

/** One gain for the whole pack: the loudest moment under the ceiling, and no louder than every download is. */
export function packGain(mixes: readonly Float32Array[]): number {
  let peak = 0; let lufs = -Infinity;
  for (const m of mixes) {
    peak = Math.max(peak, peakOf(m));
    const meter = new LoudnessMeter(SAMPLE_RATE);
    const n = m.length / 2; const l = new Float32Array(n); const rr = new Float32Array(n);
    for (let i = 0; i < n; i++) { l[i] = m[2 * i]; rr[i] = m[2 * i + 1]; }
    meter.push([l, rr]);
    lufs = Math.max(lufs, meter.integrated());
  }
  return peak > 0 ? Math.min(dbToGain(LIMIT_CEILING_DB) / peak, dbToGain(levelGainDb(lufs))) : 1;
}

/** The stingers' peak: the player turns the music to half under one, so together they stay under the ceiling. */
const STINGER_PEAK = 0.4;
/** A short sound up to where it has rung out (72 dB under its peak), with a soft end. */
function ringOf(pcm: Float32Array): Float32Array {
  const floor = peakOf(pcm) * 10 ** (-72 / 20);
  let end = pcm.length;
  while (end > 2 && Math.abs(pcm[end - 1]) < floor && Math.abs(pcm[end - 2]) < floor) end -= 2;
  return fadeEdges(pcm.slice(0, Math.min(pcm.length, end + SAMPLE_RATE / 50)), 0, 20);
}

type ZipFile = Parameters<typeof finishZip>[1][number];

/** The last run: every file, and the zip. */
async function filesRun(r: PackRun): Promise<void> {
  const { d, row, state, dir } = r;
  await ensureRoom(d, dir, WORDS);
  const game = state.game as GameState;
  const cps = state.cps!;
  const name = row.plan.name;
  const load = async (item: Item) => sizedTo(await readPcm(pcmFile(r, item.id)), loopFrames(item.cycles, cpsOf(game, item, cps), SAMPLE_RATE));
  const pcm = new Map<string, Float32Array>();
  for (const i of game.items) if (i.what !== 'stingers') pcm.set(i.id, await load(i));
  const files: ZipFile[] = [];
  const text = (file: string, kind: string, body: string) => files.push({ file, kind, from: new TextEncoder().encode(body) });

  const stem = engineStem(name, row.project_id);
  const key = game.key ? keyName(game.key) : null;
  const tempo: TempoRow[] = [];
  /** One piece of music as WAV and OGG, and its line in the tempo sheet. Answers its place in the zip, with no ending. */
  const music = async (folder: string, piece: string, title: string, sound: Float32Array, gain: number, o: { cps?: number; bars?: number; loop?: Loop } = {}) => {
    const file = engineFile(folder, stem, piece);
    const wav = path.join(dir, `${folder}-${piece}.wav`); const ogg = path.join(dir, `${folder}-${piece}.ogg`);
    await fs.writeFile(wav, wav16(sound, gain, o.loop));
    await toOgg(wav, ogg, title, o.loop);
    files.push({ file: `${file}.wav`, kind: folder, from: wav }, { file: `${file}.ogg`, kind: folder, from: ogg });
    const frames = sound.length / 2; const at = o.cps ?? cps;
    tempo.push({ file: `${file}.wav`, bpm: at * 60 * BEATS_PER_BAR, bars: o.bars ?? (frames / SAMPLE_RATE) * at, frames, key, loop: o.loop ? { start: o.loop.start, end: o.loop.start + o.loop.length } : null });
    return file;
  };
  const web = async (file: string, title: string, sound: Float32Array, gain: number) => {
    const wav = path.join(dir, `web-${file}.wav`); const mp3 = path.join(dir, `web-${file}.mp3`);
    await fs.writeFile(wav, wav16(sound, gain));
    await toMp3(wav, mp3, title);
    await fs.rm(wav, { force: true });
    files.push({ file: `web/${file}.mp3`, kind: 'web', from: mp3 });
    return `${file}.mp3`;
  };

  const list: StageList = { tracks: {} };
  const engine: EngineList = { format: 1, title: name, bpm: +(cps * 60 * BEATS_PER_BAR).toFixed(3), key: key ?? '', beats_per_bar: BEATS_PER_BAR, sample_rate: SAMPLE_RATE, tracks: [], stingers: [] };
  const rows: GameSheet['rows'] = [];
  const piece = (t: GameTrack, trackName: string, file: string, sound: Float32Array) => {
    const frames = sound.length / 2;
    rows.push({ name: trackName, file, bars: t.cycles, seconds: frames / SAMPLE_RATE, frames, once: t.once });
    return frames;
  };
  let gain = 1;
  let intro: GameSheet['intro'] = null;

  if (game.items[0].what === 'scene') {
    const sounds = game.tracks.map((t, i) => (t.once ? fadeEdges(pcm.get(`scene-${i}`)!, 0, 30) : pcm.get(`scene-${i}`)!));
    gain = packGain(sounds);
    const pieces = enginePieces(game.tracks.map((t) => t.name));
    for (const [i, t] of game.tracks.entries()) {
      const frames = sounds[i].length / 2;
      const file = await music('music', pieces[i], `${name}: ${t.title}`, sounds[i], gain, { cps: t.cps, bars: t.cycles, ...(t.once ? {} : { loop: { start: 0, length: frames } }) });
      piece(t, t.name, file, sounds[i]);
      engine.tracks.push({ name: pieces[i], title: t.title, bars: t.cycles, frames, once: t.once, file, levels: [], intro: { file: '', frames: 0 } });
      const pad = t.once ? 0 : WEB_PAD;
      list.tracks[t.name] = { title: t.title, layers: [await web(pieces[i], `${name}: ${t.title}`, padded(sounds[i], pad), gain)], frames, pad, bars: t.cycles, beats: 4, ...(t.once ? { once: true } : {}) };
    }
  } else {
    const [t] = game.tracks;
    const loop = pcm.get('loop')!;
    const own = pcm.get('intro');
    const n = loopFrames(game.intro!.cycles, cps, SAMPLE_RATE);
    const lead = leadInto(own ? sizedTo(own, n) : fadeEdges(loop.slice(loop.length - n * 2), 2, 0), loop);
    const layers = game.layers ? LAYERS.map((l) => pcm.get(l)!) : null;
    // the player turns each layer's volume between 0 and 1 with calm always on, so the loudest it can get is one of
    // these four: with all of them under the ceiling, no setting clips
    const together = layers ? [layers[0], addUp(layers[0], layers[1]), addUp(layers[0], layers[2]), addUp(...layers)] : [];
    gain = packGain([loop, lead, ...together]);
    const frames = loop.length / 2;
    // the set: menu, level and boss are one track at three strengths, so they share its key, speed and tune
    const set = layers ? { menu: layers[0], level: addUp(layers[0], layers[1]), boss: loop } : { [t.name]: loop };
    const whole = { bars: t.cycles, loop: { start: 0, length: frames } };
    const mixes: string[] = [];
    for (const [p, sound] of Object.entries(set)) {
      const file = await music('music', p, layers ? `${name}: ${p}` : name, sound, gain, whole);
      piece(t, p, file, sound);
      mixes.push(file);
    }
    const introFile = await music('music', 'intro', `${name}: intro`, lead, gain, { bars: game.intro!.cycles });
    // both in one file, for engines that read the OGG tags: plays the way in once, then repeats the rest
    const wav = path.join(dir, 'both.wav'); const ogg = path.join(dir, 'both.ogg');
    await fs.writeFile(wav, wav16(joined(lead, loop), gain));
    await toOgg(wav, ogg, name, { start: n, length: frames });
    const both = `${engineFile('music', stem, 'intro_and_loop')}.ogg`;
    files.push({ file: both, kind: 'music', from: ogg });
    tempo.push({ file: both, bpm: cps * 60 * BEATS_PER_BAR, bars: game.intro!.cycles + t.cycles, frames: n + frames, key, loop: { start: n, end: n + frames } });
    intro = { bars: game.intro!.cycles, seconds: n / SAMPLE_RATE, frames: n };
    const webFiles: string[] = []; const layerFiles: string[] = [];
    for (const [i, l] of (layers ? LAYERS : []).entries()) {
      layerFiles.push(await music('layers', l, `${name}: ${l}`, layers![i], gain, whole));
      webFiles.push(await web(l, `${name}: ${l}`, padded(layers![i], WEB_PAD), gain));
    }
    if (!layers) webFiles.push(await web(t.name, name, padded(loop, WEB_PAD), gain));
    engine.tracks.push({
      name: 'theme', title: name, bars: t.cycles, frames, once: false, file: mixes[mixes.length - 1],
      levels: layerFiles.map((layer, i) => ({ name: LAYERS[i], mix: mixes[i], layer })), intro: { file: introFile, frames: n },
    });
    list.tracks.theme = {
      layers: webFiles, frames, pad: WEB_PAD, bars: t.cycles, beats: 4,
      intro: { file: await web('intro', `${name}: intro`, joined(new Float32Array(WEB_PAD * 2), lead, loop.subarray(0, WEB_PAD * 2)), gain), frames: n },
    };
  }

  // the short sounds: cut out of their one render, each as long as it rings, half as loud as the music may be
  list.stingers = {};
  const slot = Math.round(stingerBeat(cps) * STINGER_SLOT * SAMPLE_RATE);
  const shorts = await readPcm(pcmFile(r, 'stingers'));
  for (const [i, s] of STINGERS.entries()) {
    const sound = ringOf(sizedTo(shorts.subarray(i * slot * 2, (i + 1) * slot * 2), slot));
    const frames = sound.length / 2;
    const level = STINGER_PEAK / Math.max(peakOf(sound), 1e-9);
    const file = await music('stingers', s, `${name}: ${s}`, sound, level);
    engine.stingers.push({ name: s, file, frames, at: STINGER_PLAY[s].at, stop: Boolean(STINGER_PLAY[s].stop) });
    list.stingers[s] = { file: await web(`stinger-${s}`, `${name}: ${s}`, sound, level), frames, ...STINGER_PLAY[s] };
  }

  const bpm = Math.round(cps * 60 * 4 * 100) / 100;
  const certificate = await packCertificate(r);
  const sheet: GameSheet = { track: name, stem, bpm, key: game.key, rows, intro, layers: Boolean(game.layers), stingers: true, certificate };
  text('read-me.txt', 'text', readMeText(sheet, d.termsUrl));
  text('credits.txt', 'text', gameCreditsText({ track: name, credits: soundCreditsNeeded(state.sounds ?? [], d.packs), termsUrl: d.termsUrl }));
  text('ai-disclosure.txt', 'text', disclosureText(name));
  if (certificate) text('certificate.txt', 'certificate', certificate.text);
  files.push(...(await badgeFiles()).map((b) => ({ ...b, kind: 'badge' })));
  text('web/track.json', 'web', `${JSON.stringify({ title: name, bpm, key, ...list }, null, 2)}\n`);
  for (const [f, body] of Object.entries(await playerFiles())) text(`web/${f}`, 'web', body);
  text('track.json', 'engine', `${JSON.stringify(engine, null, 2)}\n`);
  for (const [f, body] of Object.entries(await helperFiles())) text(f, 'engine', body);
  text('tempo-sheet.csv', 'text', tempoSheet(tempo, SAMPLE_RATE));
  const first = rows[0];
  await finishZip(r, files, {
    seconds: first.seconds, frames: first.frames, sampleRate: SAMPLE_RATE, midi: null,
    ...(certificate ? { certificate: { id: certificate.id, url: certificate.url } } : {}),
    loop: { startCycle: game.tracks[0].start, cycles: game.tracks[0].cycles, seconds: first.seconds, wrapped: true },
    game: {
      format: GAME_FORMAT, stem, bpm, key, layers: sheet.layers, stingers: sheet.stingers, intro: intro && { bars: intro.bars, seconds: intro.seconds },
      tracks: rows.map((x, i) => ({ ...x, title: game.tracks.length === rows.length ? game.tracks[i].title : x.name })),
    },
  });
  log.info('game files made', { pack: row.id, tracks: rows.length });
}

export const gameRecipe: PackRecipe = {
  kind: 'game',
  job: GAME_JOB,
  words: WORDS,
  allowed: (d) => d.gameAllowed,
  fresh: (m) => m.game?.format === GAME_FORMAT,
  plan: (_code, name) => ({ json: { name, zip: gameZipName(name), files: [], parts: [], most: MOST }, steps: MOST, files: [], tooMany: null }),
  async run(r) {
    const { row, state } = r;
    if (row.step === 0) { await planRun(r); return false; }
    const item = (state.game as GameState).items[row.step - 1];
    if (item) { await renderItem(r, item); return false; }
    await filesRun(r);
    return true;
  },
};
addPackRecipe(gameRecipe);
