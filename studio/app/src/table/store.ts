// What the game table holds, one for the page: the scene that sounds and the one that comes in, its strength, the
// ambience, the effects and the mix. The public page, the signed-in Board and the player link all show it. Music is
// asked of the song runtime (runtime/protocol.ts `deck…`), ambience and effects of the page's own player
// (sounds/player.ts). Nothing here makes a track or costs a change: playing a table is free, always.
import { useSyncExternalStore } from 'react';
import { clampStrength, PLAIN_MIX, type Ending, type Strength, type TableMix, type Theme, type ThemeKind, type TuneForm } from '@shawarma/shared';
import { getRuntime } from '../runtime/client';
import type { DeckStep } from '../runtime/protocol';
import { claimSound, onOtherSound } from '../audio/oneSound';
import { track } from '../seo/track';
import { appErrorText } from '../songs/pageError';
import { AMBIENCES, type AmbienceId } from './ambience/list';
import { createAhead } from './ahead';
import { NO_AMB, type AmbLevels, type SceneView, type TableView } from './doc';
import type { EffectId } from './sounds/effects';
import { createTableSounds, type TableSounds } from './sounds/player';

/** Seconds the music takes to fade when it is put off. */
export const OFF_SEC = 3;
export interface Faders { ambience: number; effects: number }
export type Ready = { kind: 'no' } | { kind: 'loading'; done: number; of: number } | { kind: 'ok'; table: string } | { kind: 'failed'; missing: number };
export interface TableState {
  /** The scene that sounds, and the one that comes in at the bar line. */
  scene: string | null;
  next: string | null;
  /** The scene played last: what the round button starts again. */
  last: string | null;
  /** A tap on its way: this scene's sounds are loading. */
  starting: string | null;
  /** When bar 0 of the newest scene is heard (Date.now), its bars a second, its strengths by bar. */
  startMs: number;
  cps: number;
  strengths: DeckStep[];
  strength: Strength;
  mix: TableMix;
  amb: Record<AmbienceId, number>;
  faders: Faders;
  /** Ambience changes with the scene. */
  follow: boolean;
  /** An ending or a theme that plays now (until: Date.now). */
  tune: { id: string; until: number } | null;
  /** An iPhone before its first tap in the player. */
  needsTap: boolean;
  error: string | null;
  ready: Ready;
}

const fresh = (): TableState => ({ scene: null, next: null, last: null, starting: null, startMs: 0, cps: 0.5, strengths: [], strength: 2, mix: { ...PLAIN_MIX }, amb: { ...NO_AMB },
  faders: { ambience: 0.7, effects: 0.8 }, follow: true, tune: null, needsTap: false, error: null, ready: { kind: 'no' } });
let state = fresh();
let table: TableView | null = null;
const listeners = new Set<() => void>();
let sounds: TableSounds | null = null;
const sound = () => (sounds ??= createTableSounds());
/** Ambience a person set by hand for a scene: it comes back with the scene. */
const ownAmb = new Map<string, Record<AmbienceId, number>>();
let turn = 0;
let landing: ReturnType<typeof setTimeout> | undefined;
let tuneEnd: ReturnType<typeof setTimeout> | undefined;

/** What was done, for a player link (link/host.ts): each browser at the table does the same. */
export type TableEvent = { type: 'scene' | 'off' | 'strength' | 'ambience' } | { type: 'effect'; id: EffectId } | { type: 'tune'; tune: TuneAsk; bar: number };
export type TuneAsk = { kind: 'theme'; theme: Pick<Theme, 'kind' | 'steps'>; form: TuneForm; id?: string } | { kind: 'ending'; which: Ending };
const watchers = new Set<(e: TableEvent) => void>();
export const onTableEvent = (fn: (e: TableEvent) => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
const tell = (e: TableEvent) => { for (const w of watchers) w(e); };

function set(patch: Partial<TableState>) {
  state = { ...state, ...patch };
  if (import.meta.env.DEV) (window as unknown as { __table?: object }).__table = { ...state, get heard() { return sounds?.heard() ?? 0; } };   // e2e: what the table holds
  syncWake();
  for (const l of listeners) l();
}
export const tableState = () => state;
export const currentTable = () => table;
/** Every scene seen on this page: one goes on playing while another table is looked at. */
const known = new Map<string, SceneView>();
export const sceneOf = (id: string | null): SceneView | undefined => (id === null ? undefined : table?.scenes.find((s) => s.id === id) ?? known.get(id));
/** The code each scene was last played with: a scene changed since then waits for a tap. */
const played = new Map<string, string>();
export const changedSince = (s: SceneView) => played.has(s.id) && played.get(s.id) !== s.code;

// ---- the screen stays awake while something plays, where the browser allows it ----
type WakeLock = { release(): Promise<void> };
let wake: WakeLock | null = null;
let wakeAsked = false;
const sounding = () => state.scene !== null || state.next !== null || AMBIENCES.some((a) => state.amb[a] > 0);
/** The table's music plays or is about to. */
export const tableSounds = () => state.scene !== null || state.next !== null || state.starting !== null;
function syncWake() {
  if (!sounding()) { const w = wake; wake = null; wakeAsked = false; void w?.release().catch(() => {}); return; }
  if (wake || wakeAsked || document.visibilityState !== 'visible') return;
  const api = (navigator as Navigator & { wakeLock?: { request(kind: 'screen'): Promise<WakeLock> } }).wakeLock;
  if (!api) return;
  wakeAsked = true;
  api.request('screen').then((w) => { wakeAsked = false; if (sounding()) wake = w; else void w.release().catch(() => {}); }, () => { wakeAsked = false; });
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  const rt = getRuntime();
  rt.on('deck', (m) => {
    clearTimeout(landing);
    if (!m.scene) { turn++; clearTimeout(tuneEnd); set({ scene: null, next: null, starting: null, strengths: [], tune: null }); tell({ type: 'off' }); return; }
    const here = { startMs: m.startMs, cps: m.cps, strengths: m.strengths, strength: m.strengths.at(-1)?.strength ?? state.strength };
    const wait = m.startMs - Date.now();
    if (m.scene === state.scene || wait <= 0) set({ ...here, scene: m.scene, next: null, last: m.scene });
    else {
      set({ ...here, next: m.scene, last: m.scene });
      landing = setTimeout(() => { if (state.next === m.scene) set({ scene: m.scene, next: null }); }, wait);
    }
  });
  rt.on('reloaded', () => { turn++; set({ scene: null, next: null, starting: null, strengths: [], tune: null }); });
  const go = () => { if (state.needsTap) set({ needsTap: false }); };
  rt.on('primed', go);
  rt.on('audioUnlocked', go);
  onOtherSound('table', () => offAll(0.3));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { wake = null; syncWake(); } });
  // the page's own player may sound from the first tap or key anywhere
  for (const e of ['pointerup', 'keydown']) window.addEventListener(e, () => sounds?.wake(), { capture: true });
}

const sendMix = () => getRuntime().request({ type: 'deckMix', ...state.mix }).catch(() => {});

/** The table on screen. What plays goes on, whatever is opened or changed: a new scene, or a new version of one, waits
 *  for a tap. */
export function openTable(v: TableView): void {
  listen();
  const same = table?.id === v.id;
  if (table === v) return;
  const changed = !same || table!.scenes.length !== v.scenes.length || v.scenes.some((s, i) => s.code !== table!.scenes[i].code);
  table = v;
  for (const s of v.scenes) known.set(s.id, s);
  set({ error: null, ...(same ? {} : { last: null }), ...(changed ? { ready: { kind: 'no' } as Ready } : {}) });
}

/** A line that counts its bytes loads only what is tapped. */
export const savesData = () => Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
const ahead = createAhead((s: SceneView) => getRuntime().request({ type: 'deckLoad', code: s.code, cpm: s.cpm, opens: s.opens }).then((r) => r.failed === 0, () => false));

/** Plays a scene: at once from silence, else on the next bar line. The scene that plays already: nothing changes. */
export async function playScene(id: string, at?: { startMs: number; strengths: DeckStep[] }): Promise<void> {
  listen();
  const s = sceneOf(id);
  if (!s) return;
  const rt = getRuntime();
  if (rt.soundNeedsTap()) { set({ needsTap: true, last: id }); return; }
  // another scene comes in, whatever was laid over the old one
  if (!at && id === (state.next ?? state.scene) && !state.starting && !changedSince(s)) return;
  const mine = ++turn;
  const switching = state.scene !== null;
  claimSound('table');
  set({ starting: id, error: null, last: id, strength: s.opens });
  if (state.follow) sceneAmbience(s);
  try {
    void sendMix();
    const r = await rt.request({ type: 'deck', code: s.code, id, cpm: s.cpm, strength: at?.strengths.at(-1)?.strength ?? s.opens, ...(at ? { startMs: at.startMs, strengths: at.strengths } : {}) });
    if (mine !== turn) return;
    played.set(id, s.code);
    set({ starting: null });
    if (!r) return;
    if (import.meta.env.DEV) ((window as unknown as { __tableSwitches?: object[] }).__tableSwitches ??= []).push({ scene: id, askedMs: Date.now(), ...r });   // e2e: where each scene came in
    tell({ type: 'scene' });
    if (table && !savesData()) void ahead(table.scenes, s);
    track(switching ? 'scene-switch' : 'scene-play', { scene: String(table?.scenes.indexOf(s) ?? -1) });
  } catch (e) {
    if (mine === turn) set({ starting: null, error: appErrorText(e) });
  }
}

/** The music fades out; ambience stays. */
export function musicOff(sec = OFF_SEC): void {
  turn++;
  set({ starting: null });
  void getRuntime().request({ type: 'deckStop', fadeSec: sec }).catch(() => {});
}
export function offAll(sec = OFF_SEC): void { if (state.scene || state.next || state.starting) musicOff(sec); allAmbience(NO_AMB, sec); }
/** The round button and the space bar: music off, or the last scene again. */
export function toggleMusic(): void {
  if (state.scene || state.next || state.starting) musicOff();
  else if (table?.scenes.length) void playScene(state.last && sceneOf(state.last) ? state.last : table.scenes[0].id);
}

export async function setStrength(n: number, bar?: number): Promise<void> {
  const s = clampStrength(n);
  if (!state.scene && !state.next) return;
  set({ strength: s });
  const r = await getRuntime().request({ type: 'deckStrength', strength: s, ...(bar === undefined ? {} : { bar }) }).catch(() => null);
  if (r) tell({ type: 'strength' });
  track('quick-switch', { which: `strength${s}` });
}
export const stepStrength = (by: 1 | -1) => { const to = clampStrength(state.strength + by); if (to !== state.strength) void setStrength(to); };

export function setMix(patch: Partial<TableMix>): void { listen(); set({ mix: { ...state.mix, ...patch } }); void sendMix(); }
export function setFaders(patch: Partial<Faders>): void { set({ faders: { ...state.faders, ...patch } }); sound().levels(state.faders); }

// ---- ambience ----
function allAmbience(to: AmbLevels, sec?: number) {
  const amb = { ...NO_AMB, ...to };
  for (const a of AMBIENCES) if (amb[a] !== state.amb[a]) sound().ambience(a, amb[a], sec);
  set({ amb });
}
const sceneAmbience = (s: SceneView) => allAmbience(ownAmb.get(s.id) ?? s.amb);
export function setAmbience(id: AmbienceId, level: number): void {
  listen();
  claimSound('table');
  const amb = { ...state.amb, [id]: Math.min(1, Math.max(0, level)) };
  sound().levels(state.faders);
  sound().ambience(id, amb[id]);
  set({ amb });
  const at = state.next ?? state.scene;
  if (at && state.follow) ownAmb.set(at, amb);
  tell({ type: 'ambience' });
}
/** As another browser has it (the player link). */
export function takeAmbience(to: AmbLevels): void { listen(); allAmbience(to); }
export function ambienceOff(): void { allAmbience(NO_AMB); const at = state.next ?? state.scene; if (at && state.follow) ownAmb.set(at, { ...NO_AMB }); tell({ type: 'ambience' }); }
export function setFollow(on: boolean): void { set({ follow: on }); const s = sceneOf(state.next ?? state.scene); if (on && s) sceneAmbience(s); }

export function playEffect(id: EffectId, own = true): void {
  listen();
  sound().levels(state.faders);
  sound().effect(id);
  if (own) { tell({ type: 'effect', id }); track('table-effect', { which: id }); }
}

// ---- endings and themes ----
export async function playTune(tune: TuneAsk, bar?: number): Promise<void> {
  if (!state.scene && !state.next) return;
  const { id: _id, ...bare } = tune as TuneAsk & { id?: string };
  const r = await getRuntime().request({ type: 'deckTune', tune: bare, ...(bar === undefined ? {} : { bar }) }).catch(() => null);
  if (!r) return;
  clearTimeout(tuneEnd);
  const until = r.atMs + (r.bars / r.cps) * 1000;
  set({ tune: { id: tune.kind === 'ending' ? tune.which : `${tune.id ?? ''}/${tune.form}`, until } });
  tuneEnd = setTimeout(() => set({ tune: null }), Math.max(0, until - Date.now()));
  if (bar === undefined) { tell({ type: 'tune', tune: bare as TuneAsk, bar: r.bar }); track('table-tune', { which: tune.kind === 'ending' ? tune.which : tune.form }); }
}

// ---- ready for the evening: everything is in the page, so the network may go ----
let readying = 0;
export async function getReady(): Promise<void> {
  if (!table) return;
  listen();
  const mine = ++readying;
  const t = table;
  const what = { ambience: AMBIENCES, effects: true };
  const of = t.scenes.length + sound().count(what);
  let done = 0, missing = 0;
  const step = () => { done++; if (mine === readying) set({ ready: { kind: 'loading', done, of } }); };
  set({ ready: { kind: 'loading', done, of } });
  const made = sound().load(what, step).then((r) => { missing += r.failed; });
  for (const s of t.scenes) {
    const r = await getRuntime().request({ type: 'deckLoad', code: s.code, cpm: s.cpm, themes: t.themes.map(({ kind, steps }) => ({ kind, steps })) }).catch(() => ({ failed: 1 }));
    missing += r.failed;
    step();
  }
  await made;
  if (mine === readying) set({ ready: missing ? { kind: 'failed', missing } : { kind: 'ok', table: t.id } });
  track('table-ready', { ok: missing ? 'no' : 'yes' });
}
/** The effects are made while nobody waits, so the first tap on one is heard at once. */
export function warmEffects(): void { void sound().load({ ambience: [], effects: true }, () => {}); }

/** The round button of the room: an iPhone's first tap lands in the player through it. */
export const primeButton = (el: HTMLElement | null) => getRuntime().primeOver(el, 'table');
export type { ThemeKind };

/** Scenes that may be asked for though no table with them is on screen (the player link). */
export function knowScenes(scenes: readonly SceneView[]): void { for (const s of scenes) known.set(s.id, s); }
export const knownScene = (id: string) => known.get(id);
export const subscribeTable = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
/** (Looking at the table never makes the player: the page first learns where the sounds are served, then plays.) */
export function useTable(): TableState { return useSyncExternalStore(subscribeTable, () => state, () => state); }
