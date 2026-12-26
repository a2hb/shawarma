// The visitor's own track in the orb: its real parts as rings (ownParts.ts), its levels as the track with fewer parts,
// changed on the bar line by the engine's own swap. The card's Play button plays it; this follows the engine's clock.
// Loaded by orbPlay.ts when there is a track and its engine is on the page.
import { reportBrowserError } from '../errorReports';
import type { OrbPlayer } from './orbPlay';
import type { Level } from './orbLogic';
import { PHRASE_BARS, readOwn } from './ownParts';
import type { OwnTrack } from './ownTrack';

/** The bars whose notes are read; past them the orb plays on with its rings dark. */
const READ_BARS = 128;

/** Null: the notes could not be read, or nothing sounds: the orb stays with the example. */
export async function ownPlayer(own: OwnTrack, win: Window): Promise<OrbPlayer | null> {
  const rt = await own.engine;
  const { notes, cps } = await rt.request({ type: 'noteFacts', code: own.code, begin: 0, end: READ_BARS });
  const rings = readOwn(own.code, notes);
  if (!rings) return null;

  const playing = () => own.play.dataset.playing === 'true';
  // Safari lets this engine sound only after a tap in its own frame, which lies over the card's Play (client.ts
  // primeOver). A tap on the orb could not start it: until that first play the orb stays with the example.
  if (rt.soundNeedsTap() && !playing()) {
    await new Promise<void>((ok) => {
      const watch = new MutationObserver(() => { if (playing()) { watch.disconnect(); ok(); } });
      watch.observe(own.play, { attributes: true, attributeFilter: ['data-playing'] });
    });
  }
  // the engine says where it is about 30 times a second; between two the clock runs on
  let bar: number | null = null, said = 0;
  const undoHaps = rt.on('activeHaps', (m) => { if (m.time > 0) { bar = m.time; said = win.performance.now(); } });
  const now = () => (bar === null || !playing() ? null : bar + Math.min(0.2, ((win.performance.now() - said) / 1000)) * cps);
  const top: Level = rings.leveled ? 2 : 0;
  let level: Level = top, heard: Level = top, due = 0, turn = 0;

  return {
    id: 'own', leveled: rings.leveled,
    get parts() { const at = now(); return rings.phrase(at === null ? null : Math.floor(at / PHRASE_BARS)); },
    phrase() { const at = now(); return at === null ? null : Math.floor(at / PHRASE_BARS); },
    // started and stopped by the card's button (`own.toggle`)
    start: () => Promise.resolve(false),
    stop() {},
    level: top,
    setLevel(l) {
      level = l;
      own.playAs(rings.code(l));
      if (!playing()) { heard = l; return; }
      const mine = ++turn;
      due = Infinity;
      rt.request({ type: 'swap', code: rings.code(l), restart: false }).then(
        (r) => { if (mine === turn) due = r.at; },
        (e: unknown) => { if (mine === turn) { due = 0; heard = level; } reportBrowserError(e); });
    },
    heard() {
      const at = now();
      if (due && at !== null && at >= due) { due = 0; heard = level; }
      return heard;
    },
    place() { const at = now(); return at === null ? null : (at % PHRASE_BARS) / PHRASE_BARS; },
    own: {
      toggle() { bar = null; due = 0; heard = level; own.play.click(); },
      follow(fn) {
        const watch = new MutationObserver(() => fn(playing()));
        watch.observe(own.play, { attributes: true, attributeFilter: ['data-playing'] });
        fn(playing());
        return () => { watch.disconnect(); undoHaps?.(); };
      },
    },
  };
}
