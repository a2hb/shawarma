// The person's clip, read ON THE DEVICE: never uploaded, never stored, never looked at by anyone. Only its length is
// used (and its picture, drawn into the saved video on this device).
import { MAX_CLIP_SEC, MIN_CLIP_SEC } from '@shawarma/shared';

export interface Clip { url: string; seconds: number; width: number; height: number }
export class ClipError extends Error { constructor(readonly kind: 'long' | 'short' | 'unreadable', readonly seconds?: number) { super(kind); } }

/** "0:23", "1:05" (whole seconds, rounded down; a clip's length is rounded to the nearest). */
export const clock = (sec: number) => `${Math.floor(Math.max(0, sec) / 60)}:${String(Math.floor(Math.max(0, sec) % 60)).padStart(2, '0')}`;

/** A clip length the fit takes: milliseconds, inside MIN_CLIP_SEC..max (a length given with no clip may be longer: MAX_FIT_SEC) (a phone's 60.02 s clip is 60 s). */
export function checkLength(seconds: number, max = MAX_CLIP_SEC): number {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new ClipError('unreadable');
  const ms = Math.round(seconds * 1000) / 1000;
  if (ms > max + 0.05) throw new ClipError('long', ms);
  if (ms < MIN_CLIP_SEC) throw new ClipError('short', ms);
  return Math.min(ms, max);
}

const once = (el: HTMLMediaElement, ok: string, ms: number) => new Promise<void>((resolve, reject) => {
  const done = () => { clearTimeout(timer); el.removeEventListener(ok, done); el.removeEventListener('error', fail); resolve(); };
  const fail = () => { clearTimeout(timer); el.removeEventListener(ok, done); el.removeEventListener('error', fail); reject(new ClipError('unreadable')); };
  const timer = setTimeout(fail, ms);
  el.addEventListener(ok, done);
  el.addEventListener('error', fail);
});

/**
 * The clip's length and size, from the browser's own player. A clip a browser recorded itself (WebM) can say its
 * length is unknown until the player has been to its end: it is asked to seek far ahead once.
 */
export async function readClip(file: Blob): Promise<Clip> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.preload = 'metadata';
  v.muted = true;
  v.playsInline = true;
  try {
    v.src = url;
    await once(v, 'loadedmetadata', 15_000);
    if (!Number.isFinite(v.duration)) {
      v.currentTime = 1e7;
      await once(v, 'durationchange', 15_000);
      v.currentTime = 0;
    }
    if (!v.videoWidth || !v.videoHeight) throw new ClipError('unreadable');
    const seconds = checkLength(v.duration);
    return { url, seconds, width: v.videoWidth, height: v.videoHeight };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e instanceof ClipError ? e : new ClipError('unreadable');
  } finally {
    v.removeAttribute('src');
    v.load();
  }
}
