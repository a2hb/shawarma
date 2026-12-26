/** One track of a track.json (server/src/render/gamePack.ts writes it). Times are in samples at 48000 a second. */
export interface StageTrack {
  title?: string;
  /** The layers' files, calm first. They have one length and run in step; one file: a track with no layers. */
  layers: string[];
  /** The loop's length, without the padding. */
  frames: number;
  /** Samples of the loop's own sound in front of it and after it in every file (an MP3 has no clean edges). */
  pad: number;
  bars: number;
  beats: number;
  /** Plays once and ends (a Win scene). */
  once?: boolean;
  /** The way in: plays once, then the loop starts. */
  intro?: { file: string; frames: number };
}
export interface StageStinger { file: string; frames: number; at?: 'now' | 'beat' | 'bar'; /** The music stops under it (win, lose). */ stop?: boolean }
export interface StageList { tracks: Record<string, StageTrack>; stingers?: Record<string, StageStinger>; base?: string; [more: string]: unknown }
export interface StageOptions { context?: BaseAudioContext; output?: AudioNode; base?: string; volume?: number }
/** When the change lands, in the context's time. */
export interface Lands { at: number }
export interface Stage {
  readonly playing: string | null;
  readonly next: string | null;
  readonly intensity: number;
  readonly context: BaseAudioContext | null;
  preload(name?: string): Promise<void>;
  play(name?: string, o?: { intro?: boolean }): Promise<Lands | undefined>;
  stop(seconds?: number): void;
  setIntensity(to: number, o?: { now?: boolean }): Lands | null;
  crossfadeTo(name: string, o?: { now?: boolean; fade?: number }): Promise<Lands | undefined>;
  stinger(name: string, o?: { at?: 'now' | 'beat' | 'bar'; stop?: boolean }): Promise<Lands>;
  setVolume(v: number): void;
}
export function nextBar(now: number, origin: number, bar: number, lead?: number): number;
export function layerGains(intensity: number, layers: number): number[];
export function fadeFor(bar: number, wanted?: number): number;
export function level(param: AudioParam, value: number): { at(t: number): number; move(to: number, t0: number, t1: number): void };
export function createStage(list: string | StageList, options?: StageOptions): Stage;
