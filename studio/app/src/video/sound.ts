// The fitted track's sound: rendered in the song runtime (the same offline render as a download), cut or padded to the
// clip's length exactly, to the sample. It stays on this device for the video; only "Download the track" sends it to
// the server, as any track download, under the same plan rules (Free meets the download wall; the server checks too).
import { startExportUpload } from '../api';
import type { EditorHandle } from '../editor/Editor';
import { renderChunks } from '../audio/render';
import { exportFileUrl, listExports } from '../projects/api';
import { t } from '../i18n';
import { closeEnd, levelBuffers } from '@shawarma/shared';

export const SAMPLE_RATE = 48000;
export interface Pcm { channels: [Float32Array, Float32Array]; sampleRate: number }

/** Frames in `seconds` at `rate`: the fitted track's exact length. */
export const framesOf = (seconds: number, rate = SAMPLE_RATE) => Math.round(seconds * rate);

/** Copies render chunks into one buffer of exactly `frames` (a longer render is cut, a shorter one ends in silence). */
export class ExactBuffer {
  readonly channels: [Float32Array, Float32Array];
  constructor(readonly frames: number) { this.channels = [new Float32Array(frames), new Float32Array(frames)]; }
  push(chs: Float32Array[], startSample: number) {
    if (startSample >= this.frames) return;
    const n = Math.min(chs[0].length, this.frames - startSample);
    this.channels[0].set(chs[0].subarray(0, n), startSample);
    this.channels[1].set((chs[1] ?? chs[0]).subarray(0, n), startSample);
  }
}

export async function renderFitted(editor: EditorHandle, code: string, cycles: number, seconds: number, onProgress?: (done: number) => void): Promise<Pcm> {
  editor.stop();   // live haps must not leak into the offline render
  const { pattern, cps } = await editor.evaluatePattern(code);
  const buf = new ExactBuffer(framesOf(seconds));
  const r = await renderChunks(pattern, cps, 0, cycles, (chs, start) => { buf.push(chs, start); onProgress?.(Math.min(1, (start + chs[0].length) / buf.frames)); }, { sampleRate: SAMPLE_RATE });
  if (r.missing.length) throw new Error(t('studio.audio.missing', { sounds: r.missing.join(', ') }));
  closeEnd(buf.channels, SAMPLE_RATE);
  // the render is raw: levelled to -14 LUFS and limited here, as a download is
  const [l, rr] = levelBuffers(buf.channels, SAMPLE_RATE).channels;
  return { channels: [l, rr], sampleRate: SAMPLE_RATE };
}

/** The fitted sound took longer than its limit (soundLimitMs): said in plain words, and Save can be tapped again. */
export class SoundTooSlow extends Error {}

/** How long the fitted sound may take: half a minute, plus four times the clip (it takes a second or two on a laptop). */
export const soundLimitMs = (seconds: number) => 30_000 + 4 * Math.round(seconds * 1000);

/** `work`, or SoundTooSlow after `ms`. */
export function withSoundLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new SoundTooSlow('sound too slow')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** One upload request's worth of frames (the upload splits further itself). */
const PIECE = 1 << 18;

/**
 * Sends the fitted sound as a track download (WAV and MP3, `name` its file stem) and resolves to the MP3's address.
 * Not a clip export: the server refuses it (402, pro_export) on a plan without downloads, as any track download.
 */
export async function downloadFitted(projectId: string, name: string, pcm: Pcm): Promise<{ url: string; file: string }> {
  const upload = await startExportUpload(projectId, name);
  try {
    const [l, r] = pcm.channels;
    for (let i = 0; i < l.length; i += PIECE) await upload.push([l.subarray(i, i + PIECE), r.subarray(i, i + PIECE)]);
  } catch (e) { await upload.abort(); throw e; }
  const done = await upload.finish({ sampleRate: pcm.sampleRate, channels: 2 });
  const base = done.mp3.split(/[\\/]/).pop() ?? done.mp3;
  const files = (await listExports(projectId).catch(() => [])).flatMap((e) => e.files);
  const file = files.find((f) => f.kind === 'mp3' && (f.file.split(/[\\/]/).pop() ?? f.file) === base)?.file ?? done.mp3;
  return { url: exportFileUrl(projectId, file), file: base };
}
