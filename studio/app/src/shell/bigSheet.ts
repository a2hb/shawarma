// Settings and Upgrade on a phone open as a sheet from the foot (bigSheet.css); a laptop keeps the dialog.
import { useSyncExternalStore } from 'react';
import { phoneQuery } from './phoneQuery';
import './bigSheet.css';

/** Whether the screen is phone-sized (follows resizes and rotation). False where there is no window (a page rendered to a string). */
export function useBigSheet(): boolean {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(phoneQuery()); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
    () => window.matchMedia(phoneQuery()).matches,
    () => false,
  );
}
