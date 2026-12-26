// The home page's orb, brought to life (Landing.tsx, Orb.tsx draw it; orbLogic.ts has the rules). A tap plays and stops;
// a level (the three radios, or the edge pulled out or in) adds and takes away parts on the next bar line; the notes
// light as the hand passes them. The example's three layers are the files of public/game, played by the same web player
// a game gets (shared stage.mjs); they load on the first tap, or when the page has been idle a while. Its games' short
// sounds (the first job's Win, Lose…) play over it. One sound at a time with the rest of the page (audio/oneSound.ts).
import { createStage } from '@shawarma/shared/src/stage.mjs';
import { claimSound, onOtherSound } from '../audio/oneSound';
import { preferPlaybackSession } from '../audio/audioSession';
import { reportBrowserError } from '../errorReports';
import { lang, t, type MessageKey } from '../i18n';
import { loadOptional } from '../seo/optionalPart';
import { track } from '../seo/track';
import { onOwnTrack } from './ownTrack';
import { LEVELS, LOOP_SEC, ROAD, clampPull, isHit, joining, LEVEL_RADIUS, pullLevel, ringsSvg, type Level, type RingPart } from './orbLogic';

/** What the orb plays. */
export interface OrbPlayer {
  /** For our counts. */
  id: string;
  parts: readonly RingPart[];
  /** Starts at a level, inside the tap. False: it did not start (a newer tap, or it waits for one more). */
  start(level: Level): Promise<boolean>;
  stop(): void;
  /** False: it has no levels (too few parts); the orb only plays. */
  leveled: boolean;
  /** The level it starts at. */
  level: Level;
  /** Which four bars play now, where the rings follow the track; null: none. */
  phrase?(): number | null;
  /** The visitor's own track (orbOwn.ts): another button of the page plays it; the orb taps that and follows. */
  own?: { toggle(): void; follow(fn: (playing: boolean) => void): () => void };
  /** The parts change at the next bar line. */
  setLevel(level: Level): void;
  /** The level that sounds now. */
  heard(): Level;
  /** Where the track is in its turn (0 to 1); null while nothing sounds. */
  place(): number | null;
}

const LIST = '/game/track.json';
type Stage = ReturnType<typeof createStage>;

/** "The long road" on the game player. */
export function roadPlayer(): OrbPlayer & { sting(name: string): Promise<void> } {
  let stage: Stage | null = null;
  let origin: number | null = null;
  let level: Level = 0, heard: Level = 0, due = 0;
  const get = () => (stage ??= createStage(LIST));
  return {
    id: 'road', parts: ROAD, leveled: true, level: 0,
    async start(l) {
      const s = get();
      level = heard = l;
      s.setIntensity(l / 2);
      const run = await s.play();
      if (!run) return false;
      origin = run.at; heard = level; due = 0;
      return true;
    },
    stop() { origin = null; stage?.stop(); },
    setLevel(l) {
      level = l;
      const change = stage?.setIntensity(l / 2);
      if (change && origin !== null) due = change.at; else heard = l;
    },
    heard() {
      if (due && (stage?.context?.currentTime ?? 0) >= due) { due = 0; heard = level; }
      return heard;
    },
    place() {
      const ctx = stage?.context;
      if (!ctx || origin === null || ctx.state !== 'running') return null;
      const at = ctx.currentTime - ((ctx as AudioContext).outputLatency || 0) - origin;
      return at < 0 ? 0 : (at % LOOP_SEC) / LOOP_SEC;
    },
    async sting(name) { await get().stinger(name, { stop: false }); },
  };
}

const DRAG_FROM = 6;   // px: a finger that moved less was a tap
const NUDGE_AFTER = 900, NUDGE_FOR = 420;

export function installOrb(doc: Document): () => void {
  const orb = doc.querySelector<HTMLElement>('[data-orb]');
  const deck = doc.querySelector<HTMLElement>('[data-orb-deck]');
  const go = orb?.querySelector<HTMLButtonElement>('[data-orb-go]');
  const hand = orb?.querySelector<SVGLineElement>('[data-orb-hand]');
  const levels = deck?.querySelector<HTMLFieldSetElement>('[data-orb-levels]');
  const tell = deck?.querySelector<HTMLElement>('[data-orb-tell]');
  if (!orb || !deck || !go || !hand || !levels || !tell) return () => {};
  const hear = doc.querySelector<HTMLButtonElement>('[data-hear-now]');   // "Hear a track", by the headline
  const win = doc.defaultView ?? window;
  const still = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const undo: (() => void)[] = [];
  const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, fn: (e: HTMLElementEventMap[K]) => void) => { el.addEventListener(type, fn); undo.push(() => el.removeEventListener(type, fn)); };

  const road = roadPlayer();
  let player: OrbPlayer = road;
  let level: Level = 0;
  let playing = false, waiting = false;
  let untouched = true;   // nobody chose a level or played yet
  let said = -1;   // the level the words tell of
  let turn = 0;

  const join = (words: string[]) => new Intl.ListFormat(lang(), { type: 'conjunction' }).format([...new Set(words)]);
  const say = (text: string) => { if (tell.textContent !== text) tell.textContent = text; };

  /** The controls and the rings, as things stand. */
  const paint = () => {
    const heard = playing && !waiting ? player.heard() : level;
    said = heard;
    orb.dataset.on = String(playing);
    orb.dataset.level = String(level);
    for (const g of [...Array.from(orb.querySelectorAll<SVGGElement>('[data-lv]')), ...Array.from(deck.querySelectorAll<HTMLElement>('[data-lv]'))]) {
      const lv = Number(g.dataset.lv);
      g.dataset.s = lv > level ? 'off' : lv <= heard ? 'on' : 'next';
    }
    levels.querySelectorAll<HTMLInputElement>('input').forEach((r) => { r.checked = Number(r.value) === level; });
    const like = deck.querySelector<HTMLElement>('[data-orb-like]');
    if (like) like.hidden = Boolean(player.own) || (like.hidden && !playing);
    go.dataset.playing = String(playing);
    if (hear) {
      hear.dataset.on = String(playing);   // the orb's button is the player (data-playing); this one only shows it
      hear.querySelector('[data-hear-word]')!.textContent = t(playing ? 'site.home.hearStop' : 'site.home.hearNow');
    }
    go.setAttribute('aria-label', player.own ? t(playing ? 'site.box.stop' : 'site.box.play') : t(playing ? 'site.orb.stop' : 'site.orb.play', { name: go.dataset.name ?? '' }));
    if (waiting) { say(t('site.box.loading')); return; }
    if (!player.leveled) { say(''); return; }
    const next = playing ? joining(player.parts, heard, level) : [];
    const names = (of: (p: RingPart) => boolean) => join(player.parts.filter(of).map((p) => t(`site.orb.part.${p.kind}`)));
    if (next.length) say(t('site.orb.next', { parts: names((p) => next.includes(p.id)) }));
    // a track of the visitor's: which parts a level has is its own, so the words name them
    else if (player.own) say(!playing ? t('site.orb.startOwn') : heard === 2 ? t('site.orb.heardAll') : t('site.orb.heardOwn', { parts: names((p) => p.level <= heard) }));
    else say(t(playing ? (`site.orb.heard${heard}` as MessageKey) : 'site.orb.start'));
  };

  // ---- the hand, the notes and the drums' beat: only while it plays and shows
  let frame = 0, seen = true;
  let notes: { el: Element; at: number; lv: number; lit: boolean }[] = [];
  const readNotes = () => { notes = Array.from(orb.querySelectorAll('[data-lv]')).flatMap((g) => Array.from(g.querySelectorAll('.nt')).map((el) => ({ el, at: Number(el.getAttribute('data-at')), lv: Number((g as SVGElement).dataset.lv), lit: false }))); };
  readNotes();
  /** New rings, painted as things stand (which parts sound). */
  const draw = () => { orb.querySelector('[data-orb-rings]')!.innerHTML = ringsSvg(player.parts, player.leveled); readNotes(); paint(); };
  const dark = () => { for (const n of notes) if (n.lit) { n.lit = false; n.el.classList.remove('hit'); } orb.style.removeProperty('--beat'); };
  let drawn: number | null = null;   // the four bars whose rings show
  const step = () => {
    frame = 0;
    if (!playing) return;
    const phrase = player.phrase?.() ?? null;
    if (phrase !== null && phrase !== drawn) { drawn = phrase; draw(); }
    const heard = player.heard();
    if (heard !== said && !waiting) paint();
    const at = seen ? player.place() : null;
    if (at !== null) {
      hand.setAttribute('transform', `rotate(${(at * 360).toFixed(2)} 500 500)`);
      if (!still?.matches) {
        for (const n of notes) { const lit = n.lv <= heard && isHit(at, n.at); if (lit !== n.lit) { n.lit = lit; n.el.classList.toggle('hit', lit); } }
        orb.style.setProperty('--beat', heard === 2 ? Math.max(0, 1 - ((at * 16) % 1) * 3).toFixed(3) : '0');
      }
    }
    frame = win.requestAnimationFrame(step);
  };
  const run = () => { if (!frame) frame = win.requestAnimationFrame(step); };
  const io = 'IntersectionObserver' in win ? new win.IntersectionObserver(([e]) => { seen = e.isIntersecting; }) : null;
  io?.observe(orb);

  // ---- play and stop
  const stop = () => {
    if (!playing) return;
    turn++; playing = waiting = false;
    player.stop(); dark(); paint();
  };
  const start = async () => {
    const mine = ++turn;
    untouched = false;
    preferPlaybackSession();
    playing = waiting = true;
    // first the sound (inside the tap), then the page: the other players stop at the claim
    const going = player.start(level);
    claimSound('orb', win);
    paint(); run();
    try {
      const ok = await going;
      if (mine !== turn) return;
      waiting = false;
      if (!ok) { stop(); say(t('site.box.tapToPlay')); return; }
      paint();
    } catch (e) {
      if (mine !== turn) return;
      stop(); say(t('site.box.cantPlay')); reportBrowserError(e);
    }
  };
  /** Plays, when it does not yet. */
  const begin = () => { if (playing) return; if (player.own) player.own.toggle(); else void start(); };
  const toggle = (from: 'orb' | 'button' = 'orb') => {
    track('orb-tap', { on: playing ? 'no' : 'yes', track: player.id, from }, win);
    if (player.own) player.own.toggle(); else if (playing) stop(); else void start();
  };
  /** "Hear a track": the first time with every part, so the first sound is the whole track; then as the levels stand. */
  const whole = () => { if (untouched && !player.own) { level = 2; player.setLevel(level); } };
  const choose = (next: Level, by: 'pull' | 'choice') => {
    if (next === level) return;
    level = next; untouched = false;
    player.setLevel(level);
    track('level', { to: LEVELS[level], by, track: player.id }, win);
    paint();
  };
  // the own track's sound is the card's: it stops itself
  undo.push(onOtherSound('orb', () => { if (!player.own) stop(); }, win));

  // ---- the edge: pulled out or in; a finger that did not move is a tap
  let drag: { from: number; r: number; x: number; y: number; moved: boolean } | null = null;
  let dragged = false;
  const reach = (e: PointerEvent) => { const b = orb.getBoundingClientRect(); return (Math.hypot(e.clientX - b.left - b.width / 2, e.clientY - b.top - b.height / 2) / b.width) * 1000; };
  const setEdge = (r: number | null) => { if (r === null) orb.style.removeProperty('--r'); else orb.style.setProperty('--r', (r / 500).toFixed(4)); };
  const letGo = () => { drag = null; delete orb.dataset.held; setEdge(null); };
  on(orb, 'pointerdown', (e) => {
    dragged = false;
    if (e.button || orb.dataset.flat !== undefined) return;
    drag = { from: reach(e), r: LEVEL_RADIUS[level], x: e.clientX, y: e.clientY, moved: false };
  });
  on(orb, 'pointermove', (e) => {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_FROM) return;
      drag.moved = dragged = true;
      orb.dataset.held = '';
      try { orb.setPointerCapture(e.pointerId); } catch { /* the pointer is gone already */ }
    }
    const r = clampPull(drag.r + reach(e) - drag.from);
    setEdge(r);
    choose(pullLevel(r), 'pull');
  });
  on(orb, 'pointerup', () => { const pulled = drag?.moved; letGo(); if (pulled) begin(); });
  on(orb, 'pointercancel', letGo);
  on(orb, 'click', () => { if (dragged) { dragged = false; return; } toggle(); });

  if (hear) on(hear, 'click', () => { if (!playing) whole(); toggle('button'); });

  // ---- the levels: arrow keys move them (the browser's own radios); a tap on one also plays
  on(levels, 'change', (e) => choose(Number((e.target as HTMLInputElement).value) as Level, 'choice'));
  on(levels, 'click', (e) => {
    const target = e.target as HTMLElement;
    const radio = target instanceof win.HTMLInputElement ? null : target.closest('label')?.querySelector('input');
    if (!radio) return;
    choose(Number(radio.value) as Level, 'choice');
    begin();
  });

  // ---- the games' short sounds, over the music and in its key
  doc.querySelectorAll<HTMLElement>('[data-sting]').forEach((b) => on(b, 'click', () => {
    preferPlaybackSession();
    const said = road.sting(b.dataset.sting!).catch((e: unknown) => reportBrowserError(e));
    // over the example, which is in its key; the visitor's own track stops for it
    if (player.own) claimSound('orb', win); else begin();
    b.dataset.lit = '';
    void said.then(() => win.setTimeout(() => { delete b.dataset.lit; }, 1200));
  }));

  // ---- its files wait on the device once the page is idle (a phone that saves data loads them on the tap only)
  const net = (win.navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!net?.saveData && !/2g|3g/.test(net?.effectiveType ?? '')) {
    const warm = () => { for (const f of ['track.json', 'calm.mp3', 'tense.mp3', 'fight.mp3']) void win.fetch(`/game/${f}`, { priority: 'low' } as RequestInit).then((r) => r.arrayBuffer()).catch(() => {}); };
    const idle = (win as Partial<Pick<Window, 'requestIdleCallback'>>).requestIdleCallback;   // not in every Safari
    const later = () => { if (idle) idle.call(win, warm); else win.setTimeout(warm, 2000); };
    if (doc.readyState === 'complete') later(); else { win.addEventListener('load', later, { once: true }); undo.push(() => win.removeEventListener('load', later)); }
  }

  // once, when the page opens: the edge moves out and back, to show that it can be pulled
  if (!still?.matches) {
    const timer = win.setTimeout(() => {
      if (playing || drag || level || !seen) return;
      setEdge(300);
      win.setTimeout(() => { if (!drag) setEdge(null); }, NUDGE_FOR);
    }, NUDGE_AFTER);
    undo.push(() => win.clearTimeout(timer));
  }
  paint();

  // ---- the visitor's own track takes the orb once it is made (orbOwn.ts): its parts, its notes, its levels
  let unfollow: (() => void) | undefined, latest = 0;
  const use = (p: OrbPlayer) => {
    unfollow?.();
    if (!player.own) stop();
    player = p; level = p.level; waiting = false; drawn = null; letGo();
    if (p.leveled) delete orb.dataset.flat; else orb.dataset.flat = '';
    levels.hidden = !p.leveled;
    // it says the same as the card's button: one player, not two (pageChecks.ts)
    if (p.own) go.dataset.follows = ''; else delete go.dataset.follows;
    const names = deck.querySelector<HTMLElement>('[data-orb-parts]')!;
    const words = p.parts.filter((x, i, all) => all.findIndex((y) => y.kind === x.kind) === i);
    names.replaceChildren(...words.map((x) => Object.assign(doc.createElement('li'), { textContent: t(`site.orb.part.${x.kind}`) })));
    words.forEach((x, i) => { const li = names.children[i] as HTMLElement; li.dataset.partName = x.kind; li.dataset.lv = String(x.level); });
    draw();
    unfollow = p.own?.follow((on) => {
      if (on === playing) return;
      playing = on;
      if (on) { run(); paint(); } else { dark(); drawn = null; draw(); }
    });
  };
  undo.push(onOwnTrack(win, (own) => {
    const mine = ++latest;
    void loadOptional(() => import('./orbOwn'), async (m) => {
      const p = await m.ownPlayer(own, win).catch((e: unknown) => { reportBrowserError(e); return null; });
      if (p && mine === latest) use(p);
    });
  }), () => unfollow?.());
  // tapped before this script was there (public/theme.js)
  if (orb.dataset.asked !== undefined) { if (orb.dataset.asked === 'hear') whole(); delete orb.dataset.asked; void start(); }

  return () => { stop(); win.cancelAnimationFrame(frame); io?.disconnect(); for (const u of undo.reverse()) u(); };
}
