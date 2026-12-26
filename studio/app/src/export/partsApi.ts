// The parts pack in the app (Downloads' "Parts pack" card, the phone's "Get the parts"): the calls to the server
// (server/src/http/parts.ts) and the plain rules of what the card says. The pack itself is made on the server
// (server/src/render/partsPack.ts) from the rules in shared/partsPack.ts.
import type { PackFile } from '@shawarma/shared';
import { OfflineError, failure } from '../api';
import { t } from '../i18n';
import { partNames } from '../player/partName';
import { track } from '../seo/track';

/** A file of a finished pack: what the plan says, and the rights certificate the server adds (hosted). */
export type PackFileKind = PackFile['kind'] | 'certificate';
export type PackStatus = 'queued' | 'running' | 'done' | 'failed';
export interface PackManifest {
  files: { file: string; kind: PackFileKind; bytes: number; partName?: string; sound?: string }[];
  seconds: number; frames: number; sampleRate: number;
  loop: { startCycle: number; cycles: number; seconds: number; label?: string; wrapped: boolean };
  midi: { tracks: number; notes: number; rounded: number } | null;
  noMidi?: string;
  /** The game files (server/src/render/gamePack.ts): what the zip holds. */
  game?: GameManifest;
  /** The track's rights certificate (hosted). */
  certificate?: { id: string; url: string };
}
export interface GameManifest {
  /** What every file's name starts with (absent in a pack from before the engine scripts). */
  stem?: string;
  bpm: number; key: string | null;
  tracks: { name: string; title: string; bars: number; seconds: number; frames: number; once: boolean }[];
  intro: { bars: number; seconds: number } | null;
  layers: boolean; stingers: boolean;
}
/** The two packs of a track: its parts, and its game files. */
export type PackKind = 'parts' | 'game';
/** What the server says about one track's pack (GET /api/projects/:id/parts). */
export interface PackView {
  available: boolean;
  allowed: boolean;
  files: PackFile[];
  tooMany: number | null;
  maxParts: number;
  maxSeconds: number;
  pack: null | {
    id: string; status: PackStatus; step: number; steps: number; current: boolean; createdAt: string;
    /** Of the newest version, but from before the files had what they have now: it can be made again. */
    oldFiles?: boolean;
    error?: string; code?: string;
    file?: string; bytes?: number; url?: string; manifest?: PackManifest;
  };
}

const call = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  let res: Response;
  try { res = await fetch(url, init); } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
  return res.json() as Promise<T>;
};
const partsUrl = (id: string, kind: PackKind = 'parts') => `/api/projects/${encodeURIComponent(id)}/${kind}`;

export const getParts = (id: string, kind?: PackKind) => call<PackView>(partsUrl(id, kind));
/** Asks for a pack of the newest saved version (402 on Free, 409 one in the works, 429 the day's packs). */
export const makeParts = (id: string, kind?: PackKind) => call<PackView>(partsUrl(id, kind), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
export const deleteParts = (id: string, kind?: PackKind) => call<{ ok: true }>(partsUrl(id, kind), { method: 'DELETE' });

/** Whether the pack is still being made. */
export const packBusy = (v: PackView | null) => v?.pack?.status === 'queued' || v?.pack?.status === 'running';
/** The finished pack to download, when there is one. */
export const packReady = (v: PackView | null) => (v?.pack?.status === 'done' && v.pack.url ? v.pack : null);

export interface PackRow {
  file: string; kind: PackFileKind;
  /** What the file is, in words ("Drums, alone", "Loops with no gap"). */
  what: string;
  /** Its size once the pack is made. */
  bytes?: number;
  /** A part's colour (the player's lane colours, by its place in the track); null for the other files. */
  colour: string | null;
}

/**
 * The card's list: the files of the finished pack (with their sizes), else what a pack of the track will hold.
 * A part is named as the player names it, the MIDI file by its number of parts.
 */
export function packRows(v: PackView): PackRow[] {
  const made = packReady(v)?.manifest;
  const files: (Omit<PackFile, 'kind'> & { kind: PackFileKind; bytes?: number })[] = made ? made.files : v.files;
  const parts = files.filter((f) => f.kind === 'part');
  const names = partNames(parts.map((p) => ({ name: p.partName ?? p.file, ...(p.sound ? { sound: p.sound } : {}) })));
  const midiParts = made?.midi ? made.midi.tracks : Math.max(1, parts.length);
  return files.map((f) => {
    const i = parts.indexOf(f);
    const what = f.kind === 'part' ? t('studio.parts.alone', { name: names[i]?.sound ?? f.file })
      : f.kind === 'mix' ? t('studio.parts.whole')
      : f.kind === 'midi' ? t('studio.parts.midi', { count: midiParts })
      : f.kind === 'loop' ? t('studio.parts.loop')
      : f.kind === 'certificate' ? t('studio.certificate.title')
      : t('studio.parts.credits');
    return { file: f.file, kind: f.kind, what, ...(f.bytes !== undefined ? { bytes: f.bytes } : {}), colour: i >= 0 ? `var(--track-${(i % 6) + 1})` : null };
  });
}

/** How far the pack is, as the wait words say it: "Making the parts: 3 of 9". */
export const packProgress = (v: PackView) => (v.pack ? t('studio.parts.making', { step: Math.min(v.pack.step + 1, v.pack.steps), steps: v.pack.steps }) : '');

/** Saves the zip (a link the browser downloads; the server sends it as an attachment). */
export function downloadPack(url: string, file: string, parts: number): void {
  track('parts-download', { parts: String(parts) });
  saveLink(url, file);
}
export function saveLink(url: string, file: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = file;
  document.body.append(a);
  a.click();
  a.remove();
}
