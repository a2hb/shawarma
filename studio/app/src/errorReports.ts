// The browser's errors, sent to our own server (POST /api/errors). Production builds only, the app and the public
// pages alike. What is sent: the error's type, its message and the first stack lines with email addresses replaced,
// the page's path (no query or hash) and the release. No song code, no chat text, no user: songs run in the runtime
// frame, a separate page that does not report. At most 5 different errors per page load.
import { BUILD } from './build';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const clean = (s: string, n: number) => s.replace(EMAIL, '[email]').slice(0, n);
const MAX_PER_PAGE = 5;

type Send = (body: string) => void;
const post: Send = (body) => {
  void fetch('/api/errors', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body }).catch(() => {});
};

let send: Send | null = null;
const seen = new Set<string>();

/** Sends one error (the crash screen, a caught failure worth knowing about). Does nothing until installed. */
export function reportBrowserError(e: unknown): void {
  if (!send || seen.size >= MAX_PER_PAGE) return;
  const err = e instanceof Error ? e : null;
  const message = clean(err ? err.message : String(e ?? ''), 2000);
  // "Script error." is a script from another origin hiding its error: nothing to act on
  if (!message || message === 'Script error.') return;
  const stack = err?.stack ?? '';
  // browser extensions throw into every page they touch; not ours
  if (/(chrome|moz|safari(-web)?)-extension:\/\//.test(stack)) return;
  const type = clean(err?.name ?? 'Error', 100);
  const key = `${type}:${message}`;
  if (seen.has(key)) return;
  seen.add(key);
  send(JSON.stringify({ type, message, ...(stack ? { stack: clean(stack, 8000) } : {}), path: location.pathname.slice(0, 500), ...(BUILD.version ? { release: `v${BUILD.version}` } : {}) }));
}

/** Listens for uncaught errors and rejections on `win`. `sender` is for tests. */
export function installErrorReports(win: Window = window, sender: Send = post): void {
  if (send) return;
  send = sender;
  win.addEventListener('error', (ev) => reportBrowserError((ev as ErrorEvent).error ?? (ev as ErrorEvent).message));
  win.addEventListener('unhandledrejection', (ev) => reportBrowserError((ev as PromiseRejectionEvent).reason));
}

/** Tests: forget what was sent and stop sending. */
export function resetErrorReports(): void {
  send = null;
  seen.clear();
}
