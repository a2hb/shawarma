// The pages (public and the app) check themselves and report what goes wrong for the person in front of them, into
// our own error log. Two checks:
//  - two sounds at once: after a player starts (audio/oneSound.ts), more than one player still says it plays;
//  - rage taps: one spot tapped three or more times within a second (something did not answer the tap), except on
//    controls marked data-taps-ok (made to be hit again and again, like a drum pad or the variation steppers);
//  - slow taps: the page took over 500 ms to answer a tap or a key (Performance Event Timing), with what was tapped
//    and how long after the load, at most three a page.
// Each is sent once per page; nothing personal: the player names, or the tapped thing's label.
import { reportBrowserError } from '../errorReports';

export class PageCheck extends Error {
  constructor(message: string) { super(message); this.name = 'PageCheck'; }
}

/** Taps (x, y in px, t in ms, the tapped thing's label) in; a label when this tap makes three on one spot within a second. */
export function rageDetector(taps = 3, withinMs = 1000, radiusPx = 40) {
  let recent: { x: number; y: number; t: number; label: string }[] = [];
  return (tap: { x: number; y: number; t: number; label: string }): string | null => {
    recent = recent.filter((r) => tap.t - r.t <= withinMs && r.label === tap.label && Math.hypot(r.x - tap.x, r.y - tap.y) <= radiusPx);
    recent.push(tap);
    if (recent.length < taps) return null;
    recent = [];
    return tap.label;
  };
}

const CONTROL = 'button, a, [role="button"], input, textarea, select, label';

/** What a tapped element is called, for the report: its label, else its text, else its tag (never what was typed, nor anything
 *  about a visitor's own file: whatever is inside [data-private], like the file tools' list of names). */
export function labelOf(el: Element | null): string {
  const t = el?.closest?.(CONTROL) ?? el;
  if (!t) return 'page';
  if (t.closest?.('[data-private]') || t.querySelector?.('[data-private]')) return 'private';
  if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return `${t.tagName.toLowerCase()} ${(t as HTMLInputElement).name || (t as HTMLInputElement).placeholder || ''}`.trim().slice(0, 60);
  const name = t.getAttribute('aria-label') || (t.textContent ?? '').replace(/\s+/g, ' ').trim();
  return (name || t.tagName.toLowerCase()).slice(0, 60);
}

const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'textarea']);

/** A field you type in (not a checkbox or a button that is an input), that is not switched off. */
function isTextBox(el: Element | null | undefined): boolean {
  const f = el as HTMLInputElement | null | undefined;
  return Boolean(f && !f.disabled && (f.tagName === 'TEXTAREA' || TEXT_TYPES.has(f.type || 'text')));
}

const SOUND_EVENT = 'shawarma:sound';
const SLOW_TAP_MS = 500;
const SLOW_TAPS_PER_PAGE = 3;

type TapTiming = PerformanceEntry & { interactionId?: number; target?: Element | null };

/** Reports taps the page answered slowly. Returns a function that stops it. Nothing where the browser lacks it. */
function watchSlowTaps(win: Window, report: (e: Error) => void): () => void {
  const Observer = (win as Window & { PerformanceObserver?: typeof PerformanceObserver }).PerformanceObserver;
  if (!Observer) return () => {};
  let left = SLOW_TAPS_PER_PAGE;
  const observer = new Observer((list) => {
    for (const e of list.getEntries() as TapTiming[]) {
      // no interaction id: the browser's own event, not a person's tap or key
      if (left === 0 || e.duration <= SLOW_TAP_MS || !e.interactionId) continue;
      left -= 1;
      report(new PageCheck(`slow tap: ${Math.round(e.duration)} ms on "${labelOf(e.target ?? null)}", ${Math.round(e.startTime)} ms after load (${win.location.pathname})`));
    }
  });
  try { observer.observe({ type: 'event', durationThreshold: SLOW_TAP_MS, buffered: true } as PerformanceObserverInit); } catch { return () => {}; }
  return () => observer.disconnect();
}

/** Starts both checks on a public page. Returns a function that stops them. */
export function installPageChecks(doc: Document, report: (e: Error) => void = reportBrowserError): () => void {
  const win = doc.defaultView as (Window & { __pageChecks?: boolean }) | null;
  // once per page: the public pages' script and the app may both start it
  if (!win || win.__pageChecks) return () => {};
  win.__pageChecks = true;
  const rage = rageDetector();
  const sent = new Set<string>();
  const once = (msg: string) => { if (sent.has(msg)) return; sent.add(msg); report(new PageCheck(msg)); };
  const onTap = (e: PointerEvent) => {
    if (/^\/admin(\/|$)/.test(win.location.pathname)) return;
    // a mouse's triple-click on text selects a paragraph to copy it, not a missed tap; a finger on text that looks
    // tappable is still a problem, so only the mouse is skipped
    if (e.pointerType === 'mouse' && !(e.target as Element | null)?.closest?.(CONTROL)) return;
    // a mouse's triple-click in a text box selects a line to edit it; a finger there is still counted (a keyboard that
    // does not open)
    if (e.pointerType === 'mouse' && isTextBox((e.target as Element | null)?.closest?.('input, textarea'))) return;
    // a control made to be hit again and again (a drum pad in the sounds list) is played, not missed
    if ((e.target as Element | null)?.closest?.('[data-taps-ok]')) return;
    const label = rage({ x: e.clientX, y: e.clientY, t: e.timeStamp, label: labelOf(e.target as Element) });
    if (label) once(`rage taps on "${label}" (${win.location.pathname})`);
  };
  let timer = 0;
  const onSound = () => {
    win.clearTimeout(timer);
    // a moment for the others to stop (a fade), then count the players that still say they play
    timer = win.setTimeout(() => {
      // a button that follows another one (the orb, once it shows the visitor's own track) is not a second sound
      const playing = Array.from(doc.querySelectorAll<HTMLElement>('[data-playing="true"]:not([data-follows])'));
      if (playing.length > 1) once(`two sounds at once: ${playing.map((p) => labelOf(p)).join(' + ')} (${win.location.pathname})`);
    }, 1500);
  };
  doc.addEventListener('pointerdown', onTap, { capture: true, passive: true });
  win.addEventListener(SOUND_EVENT, onSound);
  const stopSlow = /^\/admin(\/|$)/.test(win.location.pathname) ? () => {} : watchSlowTaps(win, report);
  return () => { stopSlow(); doc.removeEventListener('pointerdown', onTap, { capture: true }); win.removeEventListener(SOUND_EVENT, onSound); win.clearTimeout(timer); win.__pageChecks = false; };
}
