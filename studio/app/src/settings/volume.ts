// The listening volume: one slider for everything Shawarma plays on this device (the song, previews, the sound
// browser), applied in the song runtime (protocol `setVolume`) after the level meter, and remembered in
// localStorage. Exports are never affected.
import { getRuntime } from '../runtime/client';

const KEY = 'shawarma.volume';
export const DEFAULT_VOLUME = 0.8;

export function savedVolume(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return localStorage.getItem(KEY) !== null && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : DEFAULT_VOLUME;
  } catch { return DEFAULT_VOLUME; }
}

export function chooseVolume(volume: number): void {
  const v = Math.min(1, Math.max(0, volume));
  try { localStorage.setItem(KEY, String(v)); } catch { /* private mode: this session only */ }
  void getRuntime().request({ type: 'setVolume', volume: v }).catch(() => {});
}

/** On start (and after the runtime reloads): the remembered volume. */
export function restoreVolume(): () => void {
  const apply = () => { void getRuntime().request({ type: 'setVolume', volume: savedVolume() }).catch(() => {}); };
  apply();
  return getRuntime().on('reloaded', apply);
}
