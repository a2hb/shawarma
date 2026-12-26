// Tap counts with Umami (analytics.ts loads it, only when the build sets VITE_UMAMI_*): a few named events on
// the way to signing up and paying, the steps of Umami's goals and funnel (how many saw the page, played a
// song, made one, asked for a code, signed in). How long people stayed, how far they scrolled and where they
// tapped are Umami's own (visit time, the scroll and click heatmaps, replays), so they are not counted here.
// Where the visit came from (`src`: the /go/<source> link's `?from=`, else the in-app browser's name, e.g.
// tiktok) and the experiment's side (`x`) are set once per visit as session data (umami.identify), so every
// Umami report can be cut by them (segments). Cookieless; nothing personal. With Umami off, blocked or not
// loaded yet, nothing breaks: an event is sent once the script is there, or dropped.
import { inAppBrowser } from '@shawarma/shared/src/inAppBrowser';

export type TrackEvent = 'hear-example' | 'start-email' | 'email-failed' | 'code-sent' | 'signed-in' | 'open-browser' | 'seen' | 'make-song' | 'song-made' | 'keep-song' | 'hear-own'
  // the box pages (landing/tryBox.ts countPerson), once a page: the first real tap, key, wheel or mouse movement (by: its kind),
  // half of the box on the screen for a second, the first player that started (from: orb, clip, song...)
  | 'person' | 'box-view' | 'first-sound'
  // "Send to my laptop" (landing/tryBox.ts, the phone app's Share tab): tapped, the link sent, the link opened on the laptop
  | 'send-laptop' | 'link-sent' | 'link-opened'
  // the card after the first track (landing/tryBox.ts): the free change asked (how: the chip's id or "typed"), made, Share link tapped
  | 'free-change' | 'free-change-made' | 'share-own'
  // "Change this beat by asking" on the Learn pages (landing/learn/exampleChange.ts): asked (how: the chip's id or "typed"; example: its key), made
  | 'example-change' | 'example-change-made'
  // the guides' live editor (landing/learn/guideCode.ts): opened, once a page (guide: its path; how: edit, add or saved), and its
  // code made into a track of the account. Never the code
  | 'guide-edit' | 'guide-carry'
  // "Share after Keep" (chat/ShareLine.tsx, songs/shareNow.ts): the line shown under a kept change, a track shared in one
  // tap (from: line, dialog, more; how: sheet, copied, none), a tap on the line (kind: not-now, change-name, stop, copy, discord, embed)
  | 'share-ask' | 'share-track' | 'share-line-tap'
  // the home page's orb (landing/orbPlay.ts): a tap (on: yes or no; track: road or own; from: orb, or button for "Hear a track"), a level (to; by: pull or choice; track),
  // and the box's "More" ideas opened (landing/homeScroll.ts); the header's Sign in opened the sheet (inAppBrowser.ts)
  | 'orb-tap' | 'level' | 'ideas-more' | 'sign-in-open'
  // the home page: the "Now playing" pill used (landing/miniPlayer.ts), a ready track's "Make it mine" (landing/readyTracks.ts)
  | 'mini-play' | 'make-mine'
  // the app, signed in (account/moments.ts): the upgrade card took the chat box's place, the upgrade box was opened
  | 'limit-shown' | 'upgrade-open'
  // the welcome-back block (chat/welcomeBack.ts): shown (state: ideas, or no-changes), and a tap in it (kind: continue-play,
  // continue-open, idea, new-track, earlier-chat)
  | 'welcome-back' | 'welcome-tap'
  // this week's idea (chat/weekIdea.ts): the chip shown (place: welcome or ask; state: open, or no-changes), tapped (place: welcome,
  // ask, or mail for the weekly mail's button), and the track made (the first reply's change landed)
  | 'week-idea-shown' | 'week-idea-tap' | 'week-idea-made'
  // the player's tap controls (player/trackTaps.ts): a tap that changed the track (what: tempo, key, mute, level or sound), and their Undo
  | 'track-tap' | 'track-tap-undo'
  // an offered version's card (the day-3 come-back mail's new version): a tap on it (kind: keep, dismiss)
  | 'offer-tap'
  // a shared track's page (songs/SongPage.tsx): the change box opened, a change asked (how: the chip's id or "typed") and made,
  // "Keep my version", "Make your own", the code opened
  | 'friend-change-open' | 'friend-change' | 'friend-change-made' | 'friend-keep' | 'friend-make-own' | 'how-made'
  // "Pass the track" (songs/SongPage.tsx, friend/): a friend's first tap on the tap controls (first: mute, sound or tempo), a version
  // sent back (how: taps or words); the maker heard the friend's version, kept their own, kept the friend's
  | 'friend-taps' | 'friend-sent-back' | 'owner-heard-theirs' | 'owner-kept-mine' | 'owner-kept-theirs'
  // a named test (free Pro with an end date, account/TestAsk.tsx): its banner on screen, its ask card on screen, and the card's two buttons
  | 'test-banner-shown' | 'test-ask-shown' | 'test-keep-pro' | 'test-back-to-free' | 'test-ask-later'
  // the daily track's page (daily/DailyPage.tsx): opened (day, today: yes or no), a play, "Make your own from this", a change idea (idea: its id)
  | 'track-mail-ask' | 'daily-open' | 'daily-play' | 'daily-make-own' | 'daily-idea'
  // the library pages and the loop packs (library/LibraryPage.tsx): opened (page or month), a play, "Make your own from this", the zip
  | 'library-open' | 'library-play' | 'library-make-own' | 'pack-open' | 'pack-make-own' | 'pack-download'
  // Arabic mode (arabic/): the switch turned on (place: ask), a pick (picker: maqam, rhythm or lead; value: its id), and the
  // server's note check under a reply (result: inside, outside or partial; outside: how many notes)
  | 'arabic-mode-on' | 'arabic-pick' | 'arabic-check'
  // the download wall on Free (account/TakeTrackWall.tsx): shown (offers: track+pro, or pro), its two buttons tapped,
  // and back from a payment with the track unlocked (currency: USD or SAR)
  | 'wall-shown' | 'take-track-tap' | 'wall-pro-tap' | 'take-track-paid'
  // the parts pack (export/PartsPack.tsx): Get the parts tapped (plan: free or paid; from: laptop or phone), the upgrade
  // dialog it opened on Free, a pack this page asked for is ready (parts: how many part files), the zip downloaded
  | 'parts-open' | 'parts-paywall' | 'parts-made' | 'parts-download'
  // the game files (export/GameFiles.tsx): asked for (plan; from), Pro's dialog on Free, ready, the zip downloaded, the set
  // asked of the chat, the example page opened, and "For games" on a shared page
  | 'game-open' | 'game-paywall' | 'game-made' | 'game-download' | 'game-set' | 'game-example' | 'game-link'
  // "Music for my video" (video/MusicForVideo.tsx): opened, the track fitted (how: rule or ai), the video saved (how: device or track)
  | 'video-open' | 'video-fit' | 'video-save'
  // the installable app (push/AppAsk.tsx): the install card shown (way: prompt or ios) and its taps (kind: add, installed,
  // dismissed, not-now, show-where); the ask for messages shown and its taps (kind: yes with result on/denied/failed, not-now)
  | 'install-ask' | 'install-tap' | 'push-ask' | 'push-tap'
  // "A track for someone" (someone/): the start card opened, an occasion picked (occasion), the track made from the answers
  // (occasion; its request sent), and shared with its line (occasion). Never who it is for, never any words
  | 'someone-open' | 'someone-occasion' | 'someone-made' | 'someone-shared'
  // the game-night board (board/store.ts): a set was made, a scene played from silence / switched to (scene: its index),
  // a quick switch (which), "Open on another device" gave its link
  | 'table-effect' | 'table-tune' | 'table-ready' | 'table-link' | 'table-night' | 'table-theme' | 'table-notes' | 'table-share' | 'table-copy'
  | 'board-made' | 'scene-play' | 'scene-switch' | 'quick-switch' | 'board-other-device'
  // styles: a home style chip's 5 seconds (style: its id) and a track made from one (style, edited: yes/no); the
  // styles wall's card played and copied (track: its id); the feel card shown, and its "Change feel" (where: chat or
  // home). Never the person's words, never a name they typed
  | 'style-preview' | 'style-used' | 'wall-play' | 'wall-make-mine' | 'feel-card-shown' | 'feel-change'
  // the question screen's four cards (projects/AskFirst.tsx): a card tapped (card: describe, board, someone or ready);
  // the home page's three jobs and a track for someone (landing/startHere.ts; card: games, table, videos or someone)
  | 'ask-card' | 'start-here'
  // the file tools (landing/filetools; tool: loop, length or level): a file opened (how: own or example; found: the loop's verdict, how
  // many files, or unreadable), a result played, downloaded (how: the fix, the ending or the level; now: the join after it), the way on
  // to making a track. Never a file's name or anything else about it
  | 'file-open' | 'file-play' | 'file-download' | 'file-make'
  // the embed player: the Share box's "Copy embed code" (size: player or small), a first play in the player on another
  // site (embed/main.ts)
  | 'embed-copy' | 'embed-play';
export type TrackData = Record<string, string>;

interface Umami { track(event: string, data?: TrackData): unknown; identify?(data: TrackData): unknown }
type TrackWindow = Window & { umami?: Umami };

const SOURCE = /^[a-z0-9][a-z0-9-]{0,23}$/;

/** Where this visit came from: `?from=<source>` (what /go/<source> adds), else the in-app browser, else null. */
export function visitSource(env: { ua?: string; search?: string } = {}): string | null {
  const from = new URLSearchParams(env.search ?? location.search).get('from')?.trim().toLowerCase() ?? '';
  if (SOURCE.test(from)) return from;
  return inAppBrowser(env.ua ?? navigator.userAgent);
}

/** The experiment's side for this visitor (public/x.js sets it): "<id>:a" or "<id>:b", else null. */
export function experimentSide(win: Window = window): string | null {
  const x = (win as Window & { __shawarmaX?: unknown }).__shawarmaX;
  return typeof x === 'string' && /^[a-z0-9-]{1,40}:[ab]$/.test(x) ? x : null;
}

/** The visit's session data for Umami: `src` when the visit has a source, `x` when an experiment runs; undefined when there is neither. */
export function visitData(src: string | null, x: string | null = null): TrackData | undefined {
  const data = { ...(src ? { src } : {}), ...(x ? { x } : {}) };
  return Object.keys(data).length ? data : undefined;
}

/** Runs `send` now when Umami is there, else once the page has loaded (Umami's script is deferred). */
function whenUmami(win: Window, send: (u: Umami) => void): void {
  const go = () => {
    try {
      const u = (win as TrackWindow).umami;
      if (u && typeof u.track === 'function') { send(u); return true; }
    } catch { /* blocked or broken: never the page's problem */ }
    return false;
  };
  if (go() || win.document.readyState === 'complete') return;
  win.addEventListener('load', () => { go(); }, { once: true });
}

/** Sends `event` to Umami with `extra`. Never throws. */
export function track(event: TrackEvent, extra: TrackData = {}, win: Window = window): void {
  const data = Object.keys(extra).length ? extra : undefined;
  whenUmami(win, (u) => { u.track(event, data); });
}

/** Sets the visit's source and experiment side as Umami session data, once per page. Never throws. */
export function identifyVisit(win: Window = window): void {
  let data: TrackData | undefined;
  try { data = visitData(visitSource({ ua: win.navigator.userAgent, search: win.location.search }), experimentSide(win)); } catch { data = undefined; }
  if (!data) return;
  whenUmami(win, (u) => { if (typeof u.identify === 'function') u.identify(data!); });
}

const GOOGLE_KEY = 'shawarma-google-signin';

const session = (win: Window) => { try { return win.sessionStorage; } catch { return null; } };

/**
 * The page-wide tracking of the public pages: the visit's session data (identifyVisit), Open in Safari/Chrome
 * tapped (the way out of an in-app browser), and a note that Google sign-in started, so the app can count
 * `signed-in` when it comes back signed in (googleSignedIn). Returns a function that undoes it.
 */
export function installTracking(doc: Document): () => void {
  const win = doc.defaultView ?? window;
  // a public page after a Google sign-in started: it did not sign in (it came back with an error, or was left)
  session(win)?.removeItem(GOOGLE_KEY);
  identifyVisit(win);
  const onClick = (e: MouseEvent) => {
    const t = e.target as Element | null;
    if (t?.closest?.('[data-inapp-way] a')) { track('open-browser', {}, win); return; }
    const google = t?.closest?.('a[href^="/auth/google"]');
    // in an in-app browser the sheet opens instead (inAppBrowser.ts), so Google never starts there
    if (google && !doc.documentElement.dataset.inapp) session(win)?.setItem(GOOGLE_KEY, '1');
  };
  doc.addEventListener('click', onClick, true);

  return () => { doc.removeEventListener('click', onClick, true); };
}

/** The app, signed in: counts `signed-in` (method google) when this tab had just gone to Google to sign in. */
export function googleSignedIn(win: Window = window): void {
  const s = session(win);
  if (!s?.getItem(GOOGLE_KEY)) return;
  s.removeItem(GOOGLE_KEY);
  track('signed-in', { method: 'google' }, win);
}
