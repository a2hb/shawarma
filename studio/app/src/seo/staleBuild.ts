// A page from an older build reloads itself once. TikTok saves an ad's landing page before the tap and can show
// that copy releases later (an old first screen, chunks that are gone); the build's dist/build.json names the
// commit and release the server serves now (vite.config.ts buildStamp). Reloads at most once per served build,
// so a copy that keeps coming back can't loop. (A copy whose page script is gone can't run this: public/theme.js.)
// Also when someone comes back to a page left open (watchForNewBuild), unless they are in the middle of something.
import { BUILD } from '../build';

const KEY = 'shawarma.reloadedFor';

export async function reloadIfStale(win: Window = window, own: { commit: string; version: string } = BUILD): Promise<boolean> {
  if (!own.commit) return false;
  let commit = '';
  let version = '';
  try {
    const r = await win.fetch('/build.json', { cache: 'no-store' });
    if (!r.ok) return false;
    const b = (await r.json()) as { commit?: unknown; version?: unknown };
    commit = String(b.commit ?? '');
    version = String(b.version ?? '');
  } catch { return false; }
  if (!/^[0-9a-f]{7,40}$/i.test(commit) || (commit === own.commit && version === own.version)) return false;
  const served = `${commit}+${version}`;
  try {
    if (win.sessionStorage.getItem(KEY) === served) return false;
    win.sessionStorage.setItem(KEY, served);
  } catch { return false; } // no storage: can't guard against a loop, so don't reload
  win.location.reload();
  return true;
}

/**
 * Whether a reload now would lose something: the visitor's words in the box, a track being made or playing, the
 * sign-in sheet. The request the page itself put in the box (the home page's example, the textarea's default value)
 * is not the visitor's: untouched, it comes back with the reload.
 */
export function pageBusy(doc: Document): boolean {
  const box = doc.querySelector<HTMLTextAreaElement>('[data-try] textarea');
  const typed = Boolean(box && box.value.trim() && box.value !== (box.defaultValue ?? ''));
  return Boolean(typed || doc.querySelector('[data-try-making]') || doc.querySelector('[data-playing="true"]') || doc.querySelector('.signin-sheet'));
}

/** Looks for a new build when the page comes back on screen, or from the back-forward cache. Returns a function that stops it. */
export function watchForNewBuild(doc: Document, win: Window, check: () => unknown = () => reloadIfStale(win)): () => void {
  const back = () => { if (doc.visibilityState === 'visible' && !pageBusy(doc)) void check(); };
  // not on the first load: client.ts has just looked
  const onShow = (e: PageTransitionEvent) => { if (e.persisted) back(); };
  doc.addEventListener('visibilitychange', back);
  win.addEventListener('pageshow', onShow);
  return () => { doc.removeEventListener('visibilitychange', back); win.removeEventListener('pageshow', onShow); };
}
