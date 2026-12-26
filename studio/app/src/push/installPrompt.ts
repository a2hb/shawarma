// Chromium's offer to install the site (Android, desktop): it comes once per page load, early, as
// `beforeinstallprompt`. main.tsx installs this listener before anything draws, so the offer is held for the install
// card (AppAsk.tsx), which opens it from its one button. Safari has no such offer (the card shows the two steps).
import { useSyncExternalStore } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let held: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const tell = () => { for (const l of listeners) l(); };

/** Starts listening (once). */
export function watchInstallPrompt(win: Window = window): void {
  win.addEventListener('beforeinstallprompt', (e) => {
    // the browser's own mini-bar stays away: the card asks at a better moment
    e.preventDefault();
    held = e as InstallPromptEvent;
    tell();
  });
  win.addEventListener('appinstalled', () => { held = null; installed = true; tell(); });
}

/** Whether the browser's install offer is held now. */
export const canPrompt = () => held !== null && !installed;
export function useCanPrompt(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, canPrompt, () => false);
}

/** Opens the browser's install dialog; the offer is used up either way. */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'none'> {
  const e = held;
  if (!e) return 'none';
  held = null;
  tell();
  await e.prompt();
  return (await e.userChoice.catch(() => ({ outcome: 'dismissed' as const }))).outcome;
}

/** Running as the installed app. */
export function standalone(win: Window = window): boolean {
  return win.matchMedia?.('(display-mode: standalone)').matches === true || (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
}
