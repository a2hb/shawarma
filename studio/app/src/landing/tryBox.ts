// A song before signing up, in the home page's first screen (Landing.tsx prerenders the form `[data-try]`): the
// visitor types what they want to hear, the AI makes it (server: demo/tryRoutes.ts) and it plays here with the same
// engine as the editor; "Keep this song" opens the email sign-in, which lands in the editor with the song
// (/open?try=<id>). One per phone. The engine loads while the song is made (from the first touch of the box) and the
// song plays by itself when it is ready; where the browser would refuse a sound with no tap (an iPhone whose engine
// had no tap of its own yet), the card asks for one tap instead.
//
// The server decides when the page loads (GET /api/try): with budget for this phone's song the form makes one.
// Without budget (or offline) the same form leads to the sign-up and the note under it drops "no sign-up": never a
// "limit reached" message. If the AI fails, the same; a request that fails in the browser (an error answer, no
// answer) is also sent to our error log with its reason (errorReports.ts), as Umami only sees make-song alone. A
// request with no answer (cut by a reload or a network drop) waits for the song the server goes on making. After the
// first track, signed out: the card offers ONE free change with no account (three one-tap changes or typed words;
// the server makes it on the visitors' path and budget, one per track:
// POST /api/try/<id>/change), the changed track takes the place of the playing one, and the main button is "Keep my
// track" (the sign-up sheet with its yes-tick: seo/emailSignIn.ts). "Share link" and, on a phone, "Send to my laptop"
// are small links under it. A track opened by its own link (/open?try=<id>) keeps the plain card: Keep this track.
// Also here: the example songs' tap counts, and the "seen" count (on screen for a second, so TikTok's preloads and
// instant exits don't count). Plain DOM; the song engine loads only when there is a song to play.
import { claimSound, onOtherSound, SOUND_EVENT } from '../audio/oneSound';
import { chipWords } from './homeScrollLogic';
import { tellOwnTrack } from './ownTrack';
import { track } from '../seo/track';
import { reportBrowserError } from '../errorReports';
import { sendTryLink } from '../seo/laptopLink';
import { phoneQuery } from '../shell/phoneQuery';
import { appPath, href, langHeaders, t } from '../i18n';
import { isAdminPath } from '../admin/adminRoute';
import type { Feel } from '@shawarma/shared';
import { asFeel, feelLines } from '../chat/feel';
import { isEnter } from '../shell/keys';

export interface TrySong { id: string; request: string; code: string }
/** The one-tap changes of the card, by id (the server knows what each asks for: demo/tryRoutes.ts CHANGE_CHIPS). */
export const CHANGE_CHIPS = ['faster', 'bass', 'darker'] as const;
export type ChangeChip = (typeof CHANGE_CHIPS)[number];
/** The track's free change, as the server says it: whether one is left, and what the used one asked. */
export interface FreeChange { left: boolean; chip?: ChangeChip | null; text?: string }
type Offer = { available: boolean; song?: TrySong; packsUrl?: string; change?: FreeChange; /** "The feel" of a request that named an artist or a known work */ feel?: unknown };
/** What the free change's request answers: the changed track, or that it could not be made. */
type Changed = { song?: TrySong; change?: FreeChange; packsUrl?: string; fallback?: boolean; left?: boolean };
/** Free's numbers on the card (server billing: 5 free replies a week, 3 projects; landing/faq.ts and the Pricing page say the same). */
export const FREE_CHANGES = 5;
export const FREE_PROJECTS = 3;

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
export const keepHref = (id: string) => href(`/open?try=${encodeURIComponent(id)}`);

/** An error answer from the server (the request got there), as against no answer at all. */
class Refused extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function api<T>(win: Window, url: string, body?: unknown): Promise<T> {
  const r = await win.fetch(url, body === undefined
    ? { credentials: 'same-origin', headers: langHeaders() }
    : { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', ...langHeaders() }, body: JSON.stringify(body) });
  if (!r.ok) {
    // the server's reason ("forbidden origin", ...) rather than the number: the error log groups by the words
    const why = await r.json().then((b: { error?: unknown }) => String(b?.error ?? ''), () => '');
    throw new Refused(`status ${r.status}${why ? `: ${why}` : ''}`, r.status);
  }
  return r.json() as Promise<T>;
}

/**
 * A song being made, kept for this tab: the server goes on making it when the page loses the answer. Then the page
 * asks for the phone's song until it is there (GET /api/try names it), instead of a second request.
 */
const MAKING_KEY = 'shawarma.tryMaking';
/** How long the server may take (tryRoutes.ts TURN_TIMEOUT_MS), and a little more. */
export const MAKING_MS = 130_000;
const remember = (win: Window, request: string | null) => {
  try {
    if (request) win.sessionStorage.setItem(MAKING_KEY, JSON.stringify({ request, at: Date.now() }));
    else win.sessionStorage.removeItem(MAKING_KEY);
  } catch { /* no storage: a reload loses the song, as before */ }
};
const remembered = (win: Window): { request: string; at: number } | null => {
  try {
    const v = JSON.parse(win.sessionStorage.getItem(MAKING_KEY) ?? 'null') as { request?: unknown; at?: unknown } | null;
    if (typeof v?.request === 'string' && typeof v.at === 'number' && Date.now() - v.at < MAKING_MS) return { request: v.request, at: v.at };
  } catch { /* none */ }
  return null;
};
/** Asks for this phone's song every few seconds until `until`; null when it never came. */
async function songWhenMade(win: Window, until: number, everyMs = 2500): Promise<{ song: TrySong; packsUrl?: string; change?: FreeChange; feel?: unknown } | null> {
  while (Date.now() < until) {
    await new Promise((ok) => win.setTimeout(ok, everyMs));
    const offer = await api<Offer>(win, '/api/try').catch(() => null);
    if (offer?.song) return { song: offer.song, packsUrl: offer.packsUrl, change: offer.change, feel: offer.feel };
  }
  return null;
}

/** A request of the box that failed in the browser, for our error log: "The song request failed: <reason>". */
export function songFailed(e: unknown, what: 'song request' | 'box check' | 'track play' | 'track change' = 'song request'): Error {
  const err = new Error(`The ${what} failed: ${e instanceof Error ? e.message : String(e)}`);   // raw-ok: log only (our error log)
  err.name = 'TrySongError';
  return err;
}
/** What public/vitals.js made of this visit: true (automated, known), 'screen' (a guess by its screen), else undefined. */
const botMark = (win: Window) => (win as Window & { __shawarmaBot?: boolean | 'screen' }).__shawarmaBot;
/** Counts a step of the path (server: source_visits try-<step>); never in the way. */
export const step = (win: Window, name: 'seen' | 'box' | 'keep' | 'refused' | 'focus' | 'typed' | 'person' | 'view' | 'sound' | 'odd') => {
  // public/vitals.js marked this page as automated: no count, but for the one step that checks that mark
  if (botMark(win) && name !== 'odd') return;
  void api(win, '/api/try/event', { step: name }).catch(() => {});
};

export function makingHtml(request: string): string {
  return `
    <div class="ld-prompt ld-prompt-making" role="status" aria-live="polite" data-try-making>
      <p class="ld-prompt-label">${esc(t('site.box.making'))}</p>
      <p class="ld-prompt-request">${esc(t('common.quoted', { text: request }))}</p>
      <div class="ld-prompt-bar" aria-hidden="true"><span></span></div>
      <p class="ld-prompt-hint">${esc(t('site.box.makingHint'))}</p>
    </div>`;
}

/** Whether the track's free change was made (as against still on offer, or gone unused). */
export const changeMade = (c: FreeChange | null | undefined): c is FreeChange & { text: string } => Boolean(c && !c.left && typeof c.text === 'string');
/** "faster", "more bass", "darker", or the typed words: what follows "Changed:". */
const changedWhat = (c: FreeChange) => (c.chip && CHANGE_CHIPS.includes(c.chip) ? t(`site.box.changed.${c.chip}`) : (c.text ?? '').trim());
/** "Playing", and after the free change "Playing · now faster". */
export const playingWords = (c: FreeChange | null | undefined) =>
  (changeMade(c) ? t('site.box.playingNow', { now: t(c.chip && CHANGE_CHIPS.includes(c.chip) ? `site.box.now.${c.chip}` : 'site.box.now.typed') }) : t('site.box.playing'));

export type ChangeState = 'none' | 'open' | 'busy' | 'used' | 'gone';
/** Which state the change row shows for what the server says. `none`: an older server, or nothing to offer. */
export const changeState = (c: FreeChange | null | undefined): ChangeState => (!c ? 'none' : c.left ? 'open' : changeMade(c) ? 'used' : 'none');

/**
 * The change row of the card, for one state: `open` ("Change it · 1 free change", three chips and a small box),
 * `busy` (the change is being made), `used` ("Changed: faster · Free change used" and what keeping gives), `gone`
 * (the change could not be made and cannot be asked again). `error`: a line under the open row. `example`: the box under
 * an example of the Learn pages (learn/ChangeExample.tsx), whose own line is its head, with a button that sends.
 */
export function changeHtml(state: ChangeState, change?: FreeChange | null, error = '', example = false): string {
  const head = (left: string, right: string) => `<p class="ld-prompt-label ld-change-head"><span>${esc(left)}</span><span class="ld-change-free">${esc(right)}</span></p>`;
  if (state === 'open') {
    return `${example ? '' : head(t('site.box.changeIt'), t('site.box.oneFree'))}
        <div class="ld-change-chips" role="group" aria-label="${esc(t('site.box.changeChips'))}">
          ${CHANGE_CHIPS.map((c) => `<button type="button" class="ld-pill ld-pill-line ld-change-chip" data-change-chip="${c}">${esc(t(`site.box.chip.${c}`))}</button>`).join('')}
        </div>
        <form class="ld-change-form" data-change-form novalidate>
          <input class="ld-laptop-input" type="text" name="change" maxlength="200" autocomplete="off" autocapitalize="off" enterkeyhint="send"
            aria-label="${esc(t('site.box.changeLabel'))}" placeholder="${esc(t('site.box.changeHint'))}">
          ${example ? `<button type="submit" class="ld-make">${esc(t('site.box.changeIt'))}</button>` : ''}
        </form>
        <p class="ld-prompt-error" data-change-error role="alert">${esc(error)}</p>`;
  }
  if (state === 'busy') {
    return `<div role="status" aria-live="polite">${head(t('site.box.changing'), '')}
        <div class="ld-prompt-bar" aria-hidden="true"><span></span></div>
        <p class="ld-prompt-hint ld-used-line">${esc(t('site.box.changingHint'))}</p></div>`;
  }
  if (state === 'used' && change) {
    return `${head(t('site.box.changed', { what: changedWhat(change) }), t('site.box.changeUsed'))}
        <p class="ld-prompt-hint ld-used-line">${esc(t('site.box.usedLine', { changes: FREE_CHANGES }))}</p>`;
  }
  if (state === 'gone') return `<p class="ld-prompt-hint ld-used-line" role="status">${esc(t('site.box.changeGone'))}</p>`;
  return '';
}

/**
 * The track card. `own`: the track's row, the change row (`own.change`: what the server says about its one free
 * change), then "Keep my track" (sign-up on this device) with what Free gives and the small links: "Share link", and
 * on a phone (`phone`: shell/phoneQuery.ts, the app's own phone size) "Send to my laptop", which opens the address
 * field in the card (server auth/laptopLink.ts). Without `own` (a track opened by its own link, /open?try=<id>): the
 * track's row and "Keep this track".
 */
/**
 * "The feel" on the visitor's own track: the request named an artist, a band, a known track, a film or a game; these
 * are the five plain lines the track aims for instead of a copy (the server took any name out), with the line that
 * it is a new melody and that nothing was uploaded. No name is written here; the visitor's own request, above it on
 * the card, may show one. `canChange`: the track's one free change is still there, so "Change feel" leads to it.
 * Play is the card's own row above; there is nothing to undo on a first track.
 */
export function feelHtml(feel: Feel, canChange: boolean, part = ''): string {
  return `
      <section class="ld-feel" data-feel aria-labelledby="ld-feel-title"${part}>
        <p class="ld-feel-lead">${esc(t('chat.feel.lead'))}</p>
        <p class="ld-prompt-label ld-change-head"><span id="ld-feel-title">${esc(t('chat.feel.title'))}</span><span class="ld-feel-from">${esc(t('chat.feel.from'))}</span></p>
        <dl class="ld-feel-lines">
          ${feelLines(feel).map((k) => `<div><dt>${esc(t(`chat.feel.${k}`))}</dt><dd data-feel-line="${k}">${esc(feel[k])}</dd></div>`).join('')}
        </dl>
        <p class="ld-prompt-hint ld-feel-note">${esc(t('chat.feel.note'))}</p>
        ${canChange ? `<button type="button" class="ld-keep-here" data-feel-change>${esc(t('chat.feel.change'))}</button>` : ''}
      </section>`;
}

export function songHtml(song: TrySong, phone = false, own?: { change?: FreeChange | null; feel?: Feel | null }): string {
  const row = `
      <p class="ld-prompt-label">${esc(t('site.box.yours'))}</p>
      <button type="button" class="ld-song ld-song-row" data-try-play data-playing="false" aria-label="${esc(t('site.box.play'))}">
        <span class="ld-cover ld-cover-yours"><span class="ld-cover-play" aria-hidden="true"></span></span>
        <span class="ld-song-name">${esc(t('common.quoted', { text: song.request }))}</span>
        <span class="ld-song-sound" data-try-status>${esc(t('site.box.tapToPlay'))}</span>
      </button>`;
  const keep = `data-email-signin="" data-return="${esc(keepHref(song.id))}" data-try-keep`;
  if (!own) {
    return `
    <div class="ld-prompt ld-prompt-song" data-try-song="${esc(song.id)}">${row}
      <button type="button" class="ld-make ld-make-big" ${keep}>${esc(t('site.box.keep'))}</button>
      <p class="ld-prompt-hint">${esc(t('site.box.keepHint'))}</p>
    </div>`;
  }
  const state = changeState(own.change);
  // on a phone the change row and the keep block are the card's first part; Send to my laptop swaps them for the address
  const part = phone ? ' data-laptop-part="start"' : '';
  return `
    <div class="ld-prompt ld-prompt-song ld-own" data-try-song="${esc(song.id)}"${phone ? ' data-laptop="start"' : ''}>${row}${own.feel ? feelHtml(own.feel, state === 'open', part) : ''}
      <div class="ld-own-change" data-change data-change-state="${state}"${part}>${changeHtml(state, own.change)}</div>
      <div class="ld-own-keep"${part}>
        <button type="button" class="ld-make ld-make-big" ${keep}>${esc(t('site.box.keepMine'))}</button>
        <p class="ld-prompt-hint">${esc(t('site.box.keepFree', { changes: FREE_CHANGES, projects: FREE_PROJECTS }))}</p>
        <div class="ld-own-second">
          <button type="button" class="ld-keep-here" data-try-share>${esc(t('site.box.share'))}</button>
          ${phone ? `<button type="button" class="ld-keep-here" data-laptop-open>${esc(t('site.box.sendLaptop'))}</button>` : ''}
        </div>
      </div>${!phone ? '' : `
      <form class="ld-laptop-form" data-laptop-part="form" novalidate>
        <label class="ld-prompt-label" for="ld-laptop-email">${esc(t('site.box.yourEmail'))}</label>
        <div class="ld-laptop-row">
          <input id="ld-laptop-email" class="ld-laptop-input" type="email" name="email" autocomplete="email" inputmode="email"
            autocapitalize="off" spellcheck="false" enterkeyhint="send" placeholder="${esc(t('site.form.emailPlaceholder'))}" required>
          <button type="submit" class="ld-make" data-laptop-send>${esc(t('site.box.sendLink'))}</button>
        </div>
        <p class="ld-prompt-hint">${esc(t('site.box.laptopHint'))}</p>
        <p class="ld-prompt-error" data-laptop-error role="alert"></p>
      </form>
      <div class="ld-laptop-sent" data-laptop-part="sent" role="status">
        <p class="ld-prompt-request">${esc(t('site.box.sent'))}</p>
        <button type="button" class="ld-make ld-make-big" data-laptop-back>${esc(t('site.box.keepPlaying'))}</button>
      </div>`}
    </div>`;
}

/**
 * How far the page must scroll (px, down is positive) to bring a box that hangs under the screen onto it, with `gap`
 * under it; never so far that its top leaves the screen. 0 when its bottom is on the screen already.
 */
export function scrollToShow(box: { top: number; bottom: number }, screen: number, gap: number): number {
  const under = box.bottom + gap - screen;
  if (under <= 0) return 0;
  return Math.max(0, Math.round(Math.min(under, box.top - gap)));
}

/**
 * Brings the whole track card onto the screen. The screen is what shows above an app's own bars and the keyboard
 * (visualViewport), not the layout's height.
 */
export function showWhole(win: Window, el: HTMLElement) {
  const run = () => {
    if (!el?.isConnected || typeof win.scrollBy !== 'function') return;
    const view = win.visualViewport;
    const screen = view ? view.offsetTop + view.height : win.innerHeight;
    const gap = parseFloat(win.getComputedStyle(el.ownerDocument.documentElement).getPropertyValue('--sp-3')) || 0;
    const by = scrollToShow(el.getBoundingClientRect(), screen, gap);
    if (!by) return;
    const still = Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    win.scrollBy({ top: by, behavior: still ? 'auto' : 'smooth' });
  };
  // after the card is laid out
  if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(run); else run();
}

/** The phone card's send box: Send to my laptop, the address, Send link, then Sent with Keep playing here. */
export function wireLaptop(win: Window, el: HTMLElement, song: TrySong) {
  if (!el.hasAttribute('data-laptop')) return;
  const form = el.querySelector<HTMLFormElement>('[data-laptop-part="form"]')!;
  const input = form.querySelector<HTMLInputElement>('input')!;
  const send = form.querySelector<HTMLButtonElement>('[data-laptop-send]')!;
  const error = form.querySelector<HTMLElement>('[data-laptop-error]')!;
  // each part has its own height: the card stays whole on the screen
  const show = (part: 'start' | 'form' | 'sent') => { el.dataset.laptop = part; showWhole(win, el); };
  el.querySelector('[data-laptop-open]')!.addEventListener('click', () => {
    track('send-laptop', {}, win);
    show('form');
    input.focus();
  });
  el.querySelector('[data-laptop-back]')!.addEventListener('click', () => show('start'));
  let sending = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending) return;
    const email = input.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { error.textContent = t('site.box.badEmail'); input.focus(); return; }
    error.textContent = '';
    sending = true;
    send.disabled = true;
    send.textContent = t('site.box.sending');
    const r = await sendTryLink(song.id, email, win);
    sending = false;
    send.disabled = false;
    send.textContent = t('site.box.sendLink');
    if (!r.ok) { error.textContent = r.error; return; }
    track('link-sent', { from: 'home' }, win);
    input.blur();
    show('sent');
  });
}

type Runtime = import('../runtime/client').RuntimeClient;
/** The song engine (the runtime iframe), loaded once: on the first touch of the box, else on the first play. */
let engine: Promise<Runtime> | null = null;
export function player(packsUrl: string | undefined): Promise<Runtime> {
  if (engine) return engine;
  const loading = import('../runtime/client').then(({ getRuntime, setSoundPacks }) => { setSoundPacks('hosted', packsUrl ?? null); return getRuntime(); });
  // a failed load (offline) is tried again by the next play
  loading.catch(() => { if (engine === loading) engine = null; });
  return (engine = loading);
}

/**
 * Wires a song block: play/stop with the engine, the Keep button counted (the sign-in sheet opens itself).
 * `auto`: just made, so it plays by itself, or asks for one tap where a sound with no tap would be refused.
 */
export function wireSong(win: Window, el: HTMLElement, song: TrySong, packsUrl: string | undefined, auto = false, change: FreeChange | null = null) {
  const play = el.querySelector<HTMLButtonElement>('[data-try-play]')!;
  const status = el.querySelector<HTMLElement>('[data-try-status]')!;
  let rt: Runtime | null = null;
  let playing = false;
  // the track's free change as it stands (the card's own track only): "Playing · now faster" once it is made
  let freeChange = change;
  // a play request on its way: a "stopped" now is the answer to an earlier stop (an example song stopped this one, a
  // slow phone answered late), not this play's end, so it must not turn the button back to Play
  let starting = false;
  const set = (on: boolean, words: string) => {
    playing = on; play.dataset.playing = String(on); delete play.dataset.tap;
    play.setAttribute('aria-label', t(on ? 'site.box.stop' : 'site.box.play')); status.textContent = words;
  };
  const load = async () => {
    if (rt) return rt;
    const r = await player(packsUrl);
    // this song's own pre-flight check (the server runs its code first)
    // (the orb's levels are this track with fewer parts: the whole track answers for them)
    r.setPrecheck((code: string) => api<{ ok: boolean; hang?: boolean; error?: string }>(win, `/api/try/${encodeURIComponent(song.id)}/precheck`, { code: levels.has(code) ? song.code : code })
      .then((v) => ({ hang: Boolean(v.hang), ...(v.error ? { error: v.error } : {}) })));
    r.on('stopped', () => { if (!starting) set(false, t('site.box.tapToPlay')); });
    // plain words for the visitor; the engine's own reason goes to our error log
    r.on('error', (m) => { set(false, t('site.box.stopped')); reportBrowserError(songFailed(m.error.message, 'track play')); });   // raw-ok: log only (our error log)
    rt = r;
    loaded(r);
    return r;
  };
  // the home page's orb shows and plays this track too (ownTrack.ts)
  const levels = new Set<string>();
  let sounding = '', loaded: (r: Runtime) => void = () => {};
  const engine = new Promise<Runtime>((ok) => { loaded = ok; });
  const tellOrb = () => {
    sounding = ''; levels.clear();
    if (win.document?.querySelector('[data-orb]')) tellOwnTrack(win, { id: song.id, code: song.code, play, engine, playAs: (code) => { sounding = code; levels.add(code); } });
  };
  tellOrb();
  const start = async (how: 'auto' | 'tap' | 'change') => {
    try {
      const r = await load();
      r.primeOver(null, 'player');
      set(true, playingWords(freeChange));
      claimSound('try', win);
      // the visitor played the song made for them (Umami cannot see it); the changed track starting is not a new play
      if (how !== 'change') track('hear-own', { how }, win);
      starting = true;
      await r.request({ type: 'play', code: sounding || song.code });
    } catch (e) {
      set(false, t('site.box.cantPlay'));
      reportBrowserError(songFailed(e, 'track play'));
    } finally {
      starting = false;
    }
  };
  // one sound at a time on the page (audio/oneSound.ts): an example song stops this one
  onOtherSound('try', () => { if (playing && rt) { void rt.request({ type: 'stop' }).catch(() => undefined); set(false, t('site.box.tapToPlay')); } }, win);
  play.addEventListener('click', async () => {
    if (!playing) { if (!rt) status.textContent = t('site.box.loading'); void start('tap'); return; }
    await rt?.request({ type: 'stop' }).catch(() => undefined);
    set(false, t('site.box.tapToPlay'));
  });
  if (auto) {
    void load().then((r) => {
      if (playing) return;
      if (!r.soundNeedsTap()) { void start('auto'); return; }
      // one tap, and it lands in the engine (client.ts primeOver), so the iPhone lets it sound at once
      play.dataset.tap = 'true';
      status.textContent = t('site.box.tapToHear');
      r.primeOver(play, 'player');
    }, () => {});
  }
  el.querySelector('[data-try-keep]')!.addEventListener('click', () => { step(win, 'keep'); track('keep-song', {}, win); });
  wireLaptop(win, el, song);
  wireShare(win, el, song);
  wireChange(win, el, song, {
    // the changed track takes the place of the playing one; a stopped one plays it, unless the browser wants a tap first
    changed: (next) => {
      song.code = next.song.code;
      freeChange = next.change;
      tellOrb();
      if (playing || (rt && !rt.soundNeedsTap())) { void start('change'); return; }
      void load().then((r) => {
        if (playing) return;
        if (!r.soundNeedsTap()) { void start('change'); return; }
        play.dataset.tap = 'true';
        status.textContent = t('site.box.tapToHear');
        r.primeOver(play, 'player');
      }, () => {});
    },
  });
}

/** "Share link": the track's own address (/open?try=<id>: it plays there, signed out), through the phone's share sheet or copied. */
export function wireShare(win: Window, el: HTMLElement, song: TrySong) {
  const button = el.querySelector?.<HTMLButtonElement>('[data-try-share]');
  if (!button) return;
  let back: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener('click', async () => {
    const url = new URL(keepHref(song.id), win.location.href).href;
    track('share-own', {}, win);
    const nav = win.navigator as Navigator & { share?: (d: { title?: string; url: string }) => Promise<void> };
    if (typeof nav.share === 'function') {
      // closing the share sheet is not an error
      await nav.share({ title: t('site.box.shareTitle'), url }).catch(() => undefined);
      return;
    }
    try { await nav.clipboard.writeText(url); } catch { win.prompt?.(t('site.box.share'), url); return; }
    button.textContent = t('site.box.shareCopied');
    clearTimeout(back);
    back = setTimeout(() => { button.textContent = t('site.box.share'); }, 2000);
  });
}

/** How long the page waits for a change another request is making (a second tab, a reload): as long as a track. */
export const CHANGE_WAIT_MS = MAKING_MS;

/**
 * The change row: a chip or typed words ask the server for the track's one free change; the row shows it being made,
 * then "Changed: faster · Free change used". One request at a time; the server holds the rule (one per track), so a
 * second tab or a reload gets the same changed track back. `on.changed`: the track now plays as changed.
 * `from`: the row changes one of the Learn pages' examples (learn/exampleChange.ts) instead of the visitor's own track;
 * asking again gives the change already made, so a lost answer is asked for again.
 */
export function wireChange(win: Window, el: HTMLElement, song: TrySong, on: { changed(next: { song: TrySong; change: FreeChange; packsUrl?: string }): void },
  from?: { example: string; openHref?: string | undefined }) {
  const box = el.querySelector?.<HTMLElement>('[data-change]');
  if (!box) return;
  // "Change feel": to the free change's own box, to say how (it costs the one free change, as any change here)
  el.querySelector?.<HTMLButtonElement>('[data-feel-change]')?.addEventListener('click', () => {
    track('feel-change', { where: 'home' }, win);
    box.querySelector<HTMLInputElement>('[data-change-form] input')?.focus();
  });
  let busy = false;
  const show = (state: ChangeState, change?: FreeChange | null, error = '') => {
    box.dataset.changeState = state;
    box.innerHTML = from && state === 'gone' ? exampleGoneHtml(from.openHref) : changeHtml(state, change, error, Boolean(from));
    // while the change is made, Keep my track waits: kept now, the account would get the track as it was before
    const keep = el.querySelector?.<HTMLButtonElement>('[data-try-keep]');
    if (keep) keep.disabled = state === 'busy';
    if (state === 'open') wire();
    // "Change feel" leads to the free change: it goes when the change is used or gone
    const feelChange = el.querySelector?.<HTMLButtonElement>('[data-feel-change]');
    if (feelChange) feelChange.hidden = state !== 'open';
    // the row's height changed: the card stays whole on the screen
    showWhole(win, el);
  };
  const done = (r: Changed): boolean => {
    if (!r.song || !changeMade(r.change)) return false;
    if (!from) show('used', r.change);
    on.changed({ song: r.song, change: r.change, ...(r.packsUrl ? { packsUrl: r.packsUrl } : {}) });
    return true;
  };
  /** The change another request is making (or made): asks for this phone's track until it has its change. */
  const waitForIt = async (until: number, body: object): Promise<boolean> => {
    while (Date.now() < until) {
      await new Promise((ok) => win.setTimeout(ok, 2500));
      if (from) {
        try { return done(await api<Changed>(win, '/api/try/example', { example: from.example, ...body })); } catch (e) {
          if (e instanceof Refused && e.status !== 409) return false;
          continue;
        }
      }
      const offer = await api<Offer>(win, '/api/try').catch(() => null);
      if (offer?.song?.id === song.id && changeMade(offer.change)) return done({ song: offer.song, change: offer.change });
      if (offer?.song?.id === song.id && offer.change && !offer.change.left) return false;
    }
    return false;
  };
  const ask = async (body: { chip: ChangeChip } | { change: string }) => {
    if (busy) return;
    busy = true;
    const how = 'chip' in body ? body.chip : 'typed';
    if (from) track('example-change', { how, example: from.example }, win); else track('free-change', { how }, win);
    const made = () => track(from ? 'example-change-made' : 'free-change-made', {}, win);
    show('busy');
    const at = Date.now();
    let left = true;
    try {
      const r = from
        ? await api<Changed>(win, '/api/try/example', { example: from.example, ...body })
        : await api<Changed>(win, `/api/try/${encodeURIComponent(song.id)}/change`, body);
      if (done(r)) { made(); return; }
      left = r.left !== false;
    } catch (err) {
      // 409: another tab is making it; no answer at all (a reload, a network drop): the server goes on. Wait for it.
      const waits = !(err instanceof Refused) || err.status === 409;
      if (waits && await waitForIt(at + CHANGE_WAIT_MS, body)) { made(); return; }
      // a server from before this release (404 on the route), or one that says the track is not this phone's: no row
      if (err instanceof Refused && (err.status === 404 || err.status === 409)) left = false;
      if (!(err instanceof Refused) || err.status >= 500) reportBrowserError(songFailed(err, 'track change'));
    } finally {
      busy = false;
    }
    if (left) show('open', null, t('site.box.changeFailed')); else show('gone');
  };
  const wire = () => {
    box.querySelectorAll<HTMLButtonElement>('[data-change-chip]').forEach((b) => b.addEventListener('click', () => {
      const chip = b.dataset.changeChip as ChangeChip;
      if (CHANGE_CHIPS.includes(chip)) void ask({ chip });
    }));
    const form = box.querySelector<HTMLFormElement>('[data-change-form]');
    const input = form?.querySelector<HTMLInputElement>('input');
    const error = box.querySelector<HTMLElement>('[data-change-error]');
    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const words = (input?.value ?? '').trim();
      if (words.length < 3) { if (error) error.textContent = t('site.box.changeShort'); input?.focus(); return; }
      input?.blur();
      void ask({ change: words.slice(0, 200) });
    });
  };
  if (from && !box.innerHTML) show('open');
  else if (box.dataset.changeState === 'open') wire();
}

/** An example whose free change cannot be made now (used up today, or it failed): the way on is the example in the app. */
const exampleGoneHtml = (openHref: string | undefined) => `<p class="ld-prompt-hint ld-used-line" role="status">${esc(t('learn.change.gone', { changes: FREE_CHANGES }))}</p>
        ${openHref ? `<p class="ld-change-go"><a class="ld-make" href="${esc(openHref)}">${esc(t('learn.openIn'))}</a></p>` : ''}`;

/**
 * Brings the first screen's song box to life: the visitor's song if this phone made one, the box making one when
 * there is budget, else the box leading to the sign-up. Returns a function that undoes the wiring.
 * `songId`: the page is /open?try=<id>, signed out (Root.tsx): that track is the card, whichever phone made it, with
 * Keep this track as its one button; a track that is gone leaves the box as it is on the home page.
 */
export async function installTryBox(doc: Document, opts: { songId?: string } = {}): Promise<() => void> {
  const slot = doc.querySelector<HTMLElement>('[data-try-slot]');
  const form = slot?.querySelector<HTMLFormElement>('[data-try]');
  if (!slot || !form || slot.dataset.tryWired) return () => {};
  slot.dataset.tryWired = '1';
  const win = doc.defaultView ?? window;
  const input = form.querySelector<HTMLTextAreaElement>('textarea')!;
  const error = form.querySelector<HTMLElement>('[data-try-error]')!;
  const note = doc.querySelector<HTMLElement>('[data-try-note]');
  // the home page also shows at /admin when signed out.
  const admin = isAdminPath(appPath(win.location.pathname));
  const stopSeen = admin ? () => {} : countSeen(doc, win);
  const stopPerson = admin ? () => {} : countPerson(doc, win, form);
  const original = slot.innerHTML;
  const undo = () => { stopSeen(); stopPerson(); slot.innerHTML = original; delete slot.dataset.tryWired; };

  input.addEventListener('keydown', (e) => { if (isEnter(e) && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  // A tap before the box is ready (the server's answer below can take seconds on a phone) must not send the form,
  // which reloads the page: it is held (public/theme.js holds the ones before this script ran) and done when ready.
  // A one-tap request (SongBox.tsx `chips`): the chip is a submit button of the form; its words go into the box.
  const takeChip = (e: Event): void => {
    const chip = (e as SubmitEvent).submitter?.closest<HTMLElement>('[data-try-chip]');
    if (!chip) return;
    input.value = chipWords(chip);   // "Surprise me": one of its requests
    form.setAttribute('data-try-from-chip', chip.dataset.tryChip ?? '');
  };
  const early = (e: Event) => { e.preventDefault(); takeChip(e); form.setAttribute('data-try-asked', ''); };
  form.addEventListener('submit', early);
  const ready = () => {
    form.removeEventListener('submit', early);
    form.setAttribute('data-try-ready', '');
    if (!form.hasAttribute('data-try-asked')) return;
    form.removeAttribute('data-try-asked');
    form.requestSubmit();
  };
  /** No budget (or no answer): the box is the way to sign up, as if that were always its job. */
  const toSignUp = () => {
    if (note) note.textContent = t('site.box.noteSignUp');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      takeChip(e);
      doc.querySelector<HTMLElement>('.ld-email')?.click();
    });
    ready();
  };
  const showSong = (song: TrySong, packsUrl?: string, auto = false, asked = false, change: FreeChange | null = null, feelOf: unknown = null) => {
    const feel = asked ? null : asFeel(feelOf);
    // the visitor's own track: the card with its one free change and Keep my track; a phone (the app's phone size; a
    // tablet held sideways is not one) can also send it to a laptop. A person who opened the track's own link
    // (`asked`) came to keep it: the plain card
    slot.innerHTML = asked ? songHtml(song) : songHtml(song, Boolean(win.matchMedia?.(phoneQuery()).matches), { change, feel });
    if (feel) track('feel-card-shown', { where: 'home' }, win);
    if (note) note.textContent = '';
    const card = slot.firstElementChild as HTMLElement;
    wireSong(win, card, song, packsUrl, auto, asked ? null : change);
    // just made, or the page opened on it: the whole card on the screen (a page scrolled elsewhere is left alone)
    if (auto || !(win.scrollY > 0)) showWhole(win, card);
  };

  if (opts.songId) {
    const asked = await api<TrySong & { packsUrl?: string }>(win, `/api/try/${encodeURIComponent(opts.songId)}`).catch(() => null);
    if (asked?.id && typeof asked.code === 'string') { showSong({ id: asked.id, request: asked.request, code: asked.code }, asked.packsUrl, false, true); return undo; }
  }

  let offer: Offer;
  try { offer = await api<Offer>(win, '/api/try'); } catch (err) { reportBrowserError(songFailed(err, 'box check')); toSignUp(); return undo; }
  if (offer.song) { remember(win, null); showSong(offer.song, offer.packsUrl, false, false, offer.change ?? null, offer.feel); return undo; }
  // the page reloaded while this tab's song was being made: it is still on its way
  const pending = remembered(win);
  if (pending) {
    form.hidden = true;
    form.insertAdjacentHTML('afterend', makingHtml(pending.request));
    const made = await songWhenMade(win, pending.at + MAKING_MS);
    remember(win, null);
    if (made) { track('song-made', {}, win); showSong(made.song, made.packsUrl, true, false, made.change ?? null, made.feel); return undo; }
    slot.querySelector('[data-try-making]')?.remove();
    form.hidden = false;
    offer = await api<Offer>(win, '/api/try').catch(() => ({ available: false }));
  }
  if (!offer.available) {
    // measurement only: how often the box is taken away (budget, the IP's day, no key)
    if (!admin) step(win, 'refused');
    toSignUp();
    return undo;
  }

  if (!admin) step(win, 'box');
  // measurement only: the first focus on the box and the first letter typed, once each
  if (!admin) {
    const focused = () => { form.removeEventListener('focusin', focused); step(win, 'focus'); };
    const typed = () => { input.removeEventListener('input', typed); step(win, 'typed'); };
    form.addEventListener('focusin', focused);
    input.addEventListener('input', typed);
  }
  // the engine loads from the first touch of the box, so the song can play by itself once made; on an iPhone the
  // engine lies over Make my song (client.ts primeOver), and that tap lets it sound later with no tap of its own
  const make = form.querySelector<HTMLButtonElement>('.ld-make')!;
  // a style chip's words in the box as written: the next tap on THAT chip makes the track (readyTracks.ts onAgain), so
  // the engine lies over it instead, and the track plays by itself when made. Edited words, or none: back over Make my
  // song
  const againChip = (): HTMLElement | null => {
    const id = input.dataset.tryStyle;
    if (!id || !input.value.trim() || input.value !== input.dataset.tryStyleAsk) return null;
    return Array.from(form.querySelectorAll<HTMLElement>('button[data-style]')).find((b) => b.dataset.style === id) ?? null;
  };
  // (an idea folded away under "More" is not there to tap)
  const shown = (el: HTMLElement | null) => (el?.getClientRects().length ? el : null);
  const primeChip = (r: Runtime) => r.primeOver(form.hidden ? null : shown(againChip()), 'change');
  // (a page without MutationObserver, the unit tests' stand-in window, has no engine to lay over the chip either)
  const Watch = (win as Window & { MutationObserver?: typeof MutationObserver }).MutationObserver;
  if (Watch) new Watch(() => { void engine?.then(primeChip, () => {}); }).observe(input, { attributes: true, attributeFilter: ['data-try-style', 'data-try-style-ask'] });
  input.addEventListener('input', () => { void engine?.then(primeChip, () => {}); });
  const warm = () => {
    form.removeEventListener('pointerdown', warm);
    form.removeEventListener('focusin', warm);
    void player(offer.packsUrl).then((r) => { if (!form.hidden) { r.primeOver(make, 'bar'); primeChip(r); } }, () => {});
  };
  form.addEventListener('pointerdown', warm);
  form.addEventListener('focusin', warm);
  let making = false;
  let fellBack = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (making) return;
    takeChip(e);
    if (fellBack) { doc.querySelector<HTMLElement>('.ld-email')?.click(); return; }
    // which chip made it (held on the form when the tap came before the box was ready: public/theme.js)
    const chip = form.getAttribute('data-try-from-chip');
    form.removeAttribute('data-try-from-chip');
    const typed = input.value.trim();
    // an empty box makes its first one-tap request (the home page), else the example in its placeholder
    const request = typed || input.dataset.tryDefault || input.placeholder;
    if (request.length < 3) { error.textContent = t('site.box.tooShort'); return; }
    error.textContent = '';
    making = true;
    form.hidden = true;
    form.insertAdjacentHTML('afterend', makingHtml(request));
    // the request already in the box (the home page's example, a "Made for" page's own), sent as it is, is the example a
    // one-tap request says which (no words of the visitor's: the chip's own id) a ready track's sentence sent as it is
    // ("Make it mine", readyTracks.ts) is 'ready'; changed first, it is 'typed' (edited ones are `typed`, and style-used
    // says which style they started from. Only the style's id, never the words)
    const style = typed && input.dataset.tryStyle ? input.dataset.tryStyle : '';
    const from = chip ? 'chip' : !typed || typed === (input.defaultValue ?? '').trim() ? 'example' : style && typed === input.dataset.tryStyleAsk ? 'style' : typed === input.dataset.tryReady ? 'ready' : 'typed';
    if (style) track('style-used', { style, edited: typed === input.dataset.tryStyleAsk ? 'no' : 'yes' }, win);
    track('make-song', chip ? { from, chip } : { from }, win);
    warm();
    void engine?.then((r) => { r.primeOver(null, 'bar'); r.primeOver(null, 'change'); }, () => {});
    const at = Date.now();
    let failed = false;
    remember(win, request);
    try {
      const r = await api<{ song?: TrySong; packsUrl?: string; fallback?: boolean; change?: FreeChange; feel?: unknown }>(win, '/api/try', { request });
      remember(win, null);
      if (r.song) { track('song-made', {}, win); showSong(r.song, r.packsUrl, true, false, r.change ?? null, r.feel); return; }
    } catch (err) {
      reportBrowserError(songFailed(err));
      // no answer, or "still being made" (409: this phone's track is on its way from an earlier request): wait for it
      // (a page that is reloading never gets here)
      const made = err instanceof Refused && err.status !== 409 ? null : await songWhenMade(win, at + MAKING_MS);
      remember(win, null);
      if (made) { track('song-made', {}, win); showSong(made.song, made.packsUrl, true, false, made.change ?? null, made.feel); return; }
      // a refusal (a limit) is the sign-up's own line; anything else went wrong, and the page says so
      failed = !(err instanceof Refused) || err.status >= 500;
      /* and falls back below */
    }
    // the AI failed or the budget ran out: the box comes back and now leads to the sign-up
    slot.querySelector('[data-try-making]')?.remove();
    form.hidden = false;
    making = false;
    fellBack = true;
    if (note) note.textContent = t(failed ? 'site.box.makeFailed' : 'site.box.fellBack');
    form.querySelector<HTMLButtonElement>('.ld-make')!.textContent = t('site.box.signUp');
  });
  ready();
  return undo;
}

/**
 * Counts the page as seen once it has been on screen for a second: TikTok loads ad pages before the tap and many
 * taps leave at once, so a request alone is not a view (server: source_visits try-seen).
 */
export function countSeen(doc: Document, win: Window, afterMs = 1000): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const seen = (data: Record<string, string> = {}) => {
    done = true;
    undo();
    step(win, 'seen');
    track('seen', data, win);
  };
  const check = () => {
    clearTimeout(timer);
    if (done || doc.visibilityState !== 'visible') return;
    timer = setTimeout(() => { if (!done && doc.visibilityState === 'visible') seen(); }, afterMs);
  };
  // TikTok's iPhone webview loads the page hidden and can show it with no visibilitychange, so the timer never
  // starts: a touch, a key or a scroll proves the page is on screen. A visit with no `seen` is a preload
  // nobody opened (Umami still counts its page view): Umami's "real visit" segment is the visits with `seen`.
  const touched = (e: Event) => { if (!done) seen({ via: e.type === 'scroll' ? 'scroll' : 'touch' }); };
  const INPUTS = ['pointerdown', 'touchstart', 'keydown', 'scroll'] as const;
  const undo = () => {
    clearTimeout(timer);
    doc.removeEventListener('visibilitychange', check);
    for (const type of INPUTS) doc.removeEventListener(type, touched, true);
  };
  doc.addEventListener('visibilitychange', check);
  for (const type of INPUTS) doc.addEventListener(type, touched, { capture: true, passive: true });
  check();
  return () => { done = true; undo(); };
}

/**
 * What `seen` cannot say. Three steps, each once a page, so the way from one to the next can be read:
 *  - `person`: the first real tap, key, wheel or mouse movement (the browser's own event, never a script's; a mouse that
 *    only lies where the page opened has not moved);
 *  - `view`: at least half of the box on the screen for a whole second;
 *  - `sound`: the first player that started, whichever it was (audio/oneSound.ts).
 * A page marked automated counts none of them; one marked by its screen alone counts a hand as `odd`.
 */
export function countPerson(doc: Document, win: Window, box: Element, afterMs = 1000): () => void {
  const mark = botMark(win);
  if (mark === true) return () => {};
  let at: { x: number; y: number } | null = null;
  const HANDS = ['pointerdown', 'touchstart', 'keydown', 'wheel', 'pointermove'] as const;
  const noHands = () => { for (const type of HANDS) doc.removeEventListener(type, hand, true); };
  const hand = (e: Event) => {
    if (!e.isTrusted) return;
    if (e.type === 'pointermove') {
      const { clientX: x, clientY: y } = e as PointerEvent;
      const moved = at !== null && (at.x !== x || at.y !== y);
      at ??= { x, y };
      if (!moved) return;
    }
    noHands();
    step(win, mark ? 'odd' : 'person');
    if (!mark) track('person', { by: e.type }, win);
  };
  for (const type of HANDS) doc.addEventListener(type, hand, { capture: true, passive: true });
  if (mark) return noHands;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const Observer = (win as Window & { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver;
  const io = Observer ? new Observer((entries) => {
    clearTimeout(timer);
    if ((entries.at(-1)?.intersectionRatio ?? 0) < 0.5) return;
    const look = () => {
      if (doc.visibilityState !== 'visible') { timer = setTimeout(look, afterMs); return; }   // loaded before the tap: wait for it
      io?.disconnect();
      step(win, 'view');
      track('box-view', {}, win);
    };
    timer = setTimeout(look, afterMs);
  }, { threshold: [0, 0.5] }) : null;
  io?.observe(box);

  const sound = (e: Event) => {
    win.removeEventListener(SOUND_EVENT, sound);
    step(win, 'sound');
    track('first-sound', { from: String((e as CustomEvent<string>).detail) }, win);
  };
  win.addEventListener(SOUND_EVENT, sound);
  return () => { noHands(); clearTimeout(timer); io?.disconnect(); win.removeEventListener(SOUND_EVENT, sound); };
}

/** Counts a tap on an example song (Umami hear-example), on the way to playing it (learn/listen.ts plays it). */
export function installSongTaps(doc: Document): () => void {
  const win = doc.defaultView ?? window;
  const onClick = (e: MouseEvent) => {
    const tile = (e.target as Element | null)?.closest?.<HTMLElement>('[data-song-tile]');
    if (tile && tile.dataset.playing !== 'true') track('hear-example', { song: tile.dataset.songTile! }, win);
  };
  doc.addEventListener('click', onClick, true);
  return () => doc.removeEventListener('click', onClick, true);
}
