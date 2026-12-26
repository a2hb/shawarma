// Light copies of the recorded sounds: what the player loads in place of the big originals, and how the maker
// (deploy/light-sounds.mts, on the server) and the player (app/src/audio/lightSounds.ts) name them.
//
//   a WAV of a pack       /packs/VCSL/a/b.wav    -> /packs/light-1/VCSL/a/b.ogg   (Opus, about a tenth)
//   a WAV of our own kits /kits/oud/a2.wav       -> /kits/light/oud/a2.ogg        (made with the app, in the repo)
//   where Opus would change it (loud above 20 kHz, a soft lead-in to a hit): .flac instead, the same samples exactly
//   a GM instrument       /packs/gm/<font>.js    -> /packs/light-1/gm/<font>/<i>.mp3  (one part of its key range, the
//                                                   same bytes the font holds: nothing is encoded again)
//
// A copy is offered only after a machine check against its original (deploy/light-sounds.mts, compare). What has none
// is in the list (`/packs/light-1.json`); with no list at all everything loads as before. Copies are cached for a year,
// so a change of how they are made needs a new number in LIGHT_FOLDER.

export const LIGHT_FOLDER = 'light-1';
export const LIGHT_LIST = `${LIGHT_FOLDER}.json`;
/** How each recording of our own kits is copied where it is not Opus: FLAC, or none (it stays WAV). deploy/light-sounds.test.sh keeps it true. */
export const KITS_FLAC: readonly string[] = ['808/cr', '808/oh', '909/rd'];
export const KITS_WAV: readonly string[] = ['808/hh', '808/sd', '909/cr', '909/hh', '909/oh', '909/rim', '909/sd'];

/** One key range of a GM instrument: [originalPitch, keyRangeLow, keyRangeHigh, loopStart, loopEnd, coarseTune, fineTune, sampleRate]. */
export type LightZone = [number, number, number, number, number, number, number, number];
export interface LightList {
  v: 1;
  /** By pack folder: its WAVs that have NO copy (paths inside the folder, as on disk). A folder not named has no copies. */
  wav: Record<string, string[]>;
  /** By pack folder: its WAVs whose copy is FLAC. */
  flac: Record<string, string[]>;
  /** The GM instruments that are split. */
  gm: Record<string, LightZone[]>;
}

export type LightKind = 'opus' | 'flac';
export interface LightCopy { url: string; kind: LightKind }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** The list as fetched, or null when it is not one. */
export function parseLightList(v: unknown): LightList | null {
  if (!isObject(v) || v.v !== 1 || !isObject(v.wav) || !isObject(v.flac) || !isObject(v.gm)) return null;
  if (![...Object.values(v.wav), ...Object.values(v.flac)].every((x) => Array.isArray(x) && x.every((y) => typeof y === 'string'))) return null;
  if (!Object.values(v.gm).every((z) => Array.isArray(z) && z.length > 0 && z.every((r) => Array.isArray(r) && r.length === 8 && r.every((n) => typeof n === 'number' && Number.isFinite(n))))) return null;
  return v as unknown as LightList;
}

const WAV = /\.wav$/i;
const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');
/** `<folder>/<path>.wav` to its copy's path under LIGHT_FOLDER. */
export const lightPath = (rel: string, kind: LightKind) => rel.replace(WAV, kind === 'opus' ? '.ogg' : '.flac');

/** The copy of a pack's WAV at `url` (`base`: the packs' URL), or null. */
export function lightPackUrl(url: string, base: string, list: LightList | null): LightCopy | null {
  if (!list || !url.startsWith(`${base}/`) || !WAV.test(url)) return null;
  let rel: string;
  try { rel = decodeURIComponent(url.slice(base.length + 1)); } catch { return null; }
  if (rel.includes('?') || rel.split('/').includes('..')) return null;
  const folder = rel.slice(0, rel.indexOf('/'));
  const without = Object.hasOwn(list.wav, folder) ? list.wav[folder] : null;
  const name = rel.slice(folder.length + 1);
  if (!without || without.includes(name)) return null;
  const kind = Object.hasOwn(list.flac, folder) && list.flac[folder].includes(name) ? 'flac' : 'opus';
  return { url: `${base}/${LIGHT_FOLDER}/${encodePath(lightPath(rel, kind))}`, kind };
}

/** The copy of a WAV of our own kits (`origin`: the app's), or null. */
export function lightKitUrl(url: string, origin: string): LightCopy | null {
  const m = url.startsWith(`${origin}/kits/`) && /^([a-z0-9-]+\/[a-z0-9-]+)\.wav$/.exec(url.slice(origin.length + 6));
  if (!m || KITS_WAV.includes(m[1])) return null;
  const kind = KITS_FLAC.includes(m[1]) ? 'flac' : 'opus';
  return { url: `${origin}/kits/light/${lightPath(`${m[1]}.wav`, kind)}`, kind };
}

/** The GM instrument whose file `url` is, when it is split. */
export function lightFont(url: string, base: string, list: LightList | null): { font: string; zones: LightZone[] } | null {
  const m = list && url.startsWith(`${base}/gm/`) && /^([\w-]+)\.js$/.exec(url.slice(base.length + 4));
  return m && Object.hasOwn(list!.gm, m[1]) ? { font: m[1], zones: list!.gm[m[1]] } : null;
}
export const lightZoneUrl = (base: string, font: string, zone: number) => `${base}/${LIGHT_FOLDER}/gm/${font}/${zone}.mp3`;

/** Inside each copy (an Opus comment): how long the original is, so the player gives back exactly that. */
export const LENGTH_TAG = 'SHAWARMA_LENGTH';
/** Reads `SHAWARMA_LENGTH=<frames>/<rate>` out of an Ogg Opus file's second page, or null. */
export function originalLength(bytes: Uint8Array): { frames: number; rate: number } | null {
  if (bytes.length < 64 || bytes[0] !== 0x4f || bytes[1] !== 0x67 || bytes[2] !== 0x67 || bytes[3] !== 0x53) return null;
  let head = '';
  for (let i = 0; i < Math.min(bytes.length, 2048); i++) head += String.fromCharCode(bytes[i]);
  const m = new RegExp(`${LENGTH_TAG}=(\\d{1,10})/(\\d{4,6})(?!\\d)`).exec(head);
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? { frames: Number(m[1]), rate: Number(m[2]) } : null;
}
