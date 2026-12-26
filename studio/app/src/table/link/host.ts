// The host's side of the player link: this browser says what plays and when, by the shared clock; every other
// browser at the table plays it at the same bar. While the link is open every change is placed a little further
// ahead, so the news is there before the bar line. Free for everyone (server canOpenRoom).
import { useSyncExternalStore } from 'react';
import { getRuntime } from '../../runtime/client';
import { track } from '../../seo/track';
import { currentTable, musicOff, onTableEvent, playEffect, playScene, playTune, setStrength, subscribeTable, tableState } from '../store';
import { askClock, closeRoom, getRoom, listenRoom, openRoom, sendMoment, sendState, type Keys, type RoomState, type RoomTap } from './api';
import { createClock } from './clock';

/** How far ahead a change is placed while others play along: a slow network's way there, and their sounds' start. */
export const AHEAD_TOGETHER = 0.9;
const KEY = 'shawarma.tableLink';
/** An open link comes back after a reload for so long. */
const KEEP_MS = 12 * 3600_000;
export type LinkState = { kind: 'off'; error?: boolean } | { kind: 'opening' } | { kind: 'on'; keys: Keys; players: number; online: boolean };

let link: LinkState = { kind: 'off' };
let share: { id: string; prefix: string } | null = null;
let end: (() => void) | null = null;
const watchers = new Set<() => void>();
const set = (l: LinkState) => { link = l; for (const w of watchers) w(); };
export const useLink = () => useSyncExternalStore((cb) => { watchers.add(cb); return () => { watchers.delete(cb); }; }, () => link, () => link);

/** A scene's name on the line: a ready scene's own, or its place in the shared track. Null: only this browser has it. */
export const lineId = (id: string | null, sh: { id: string; prefix: string } | null): string | null =>
  (id === null ? null : /^[a-z]+\/[a-z]+$/.test(id) ? id : sh && id.startsWith(`${sh.prefix}/`) ? `shared:${sh.id}/${id.slice(sh.prefix.length + 1)}` : null);
const fromLine = (id: string) => (share && id.startsWith(`shared:${share.id}/`) ? `${share.prefix}/${id.slice(share.id.length + 8)}` : id);

function now(offset: number): RoomState {
  const s = tableState();
  const id = lineId(s.next ?? s.scene, share);
  const amb = Object.fromEntries(Object.entries(s.amb).filter(([, l]) => l > 0));
  return { scene: id, startMs: id ? s.startMs + offset : 0, cps: s.cps || 0.5, strengths: id ? s.strengths.slice(-8).map(({ bar, strength }) => ({ bar, strength })) : [], amb, drumsOff: s.mix.drumsOff, dark: s.mix.dark };
}

function start(keys: Keys) {
  const clock = createClock(askClock);
  let sent = '', timer: ReturnType<typeof setTimeout> | undefined, ready = false, last = 0;
  const push = () => {
    timer = undefined;
    if (!ready) return;
    last = Date.now();
    const state = now(clock.offset());
    const board = (currentTable()?.scenes ?? []).map((s) => lineId(s.id, share)).filter((x): x is string => x !== null).slice(0, 24);
    // the start wanders by a millisecond with the clocks: no news
    const key = JSON.stringify([{ ...state, startMs: Math.round(state.startMs / 25) }, board]);
    if (key === sent) return;
    sent = key;
    sendState(keys, state, board).catch(() => { sent = ''; soon(1500); });
  };
  // a slider sends many: the first goes at once, the rest at most eight a second
  const soon = (ms = 0) => { timer ??= setTimeout(push, Math.max(ms, 120 - (Date.now() - last))); };
  const offTable = subscribeTable(() => soon());
  const offEvents = onTableEvent((e) => {
    if (e.type === 'effect') void sendMoment(keys, { do: 'effect', id: e.id }).catch(() => {});
    if (e.type === 'tune') {
      const scene = lineId(tableState().next ?? tableState().scene, share);
      if (scene) void sendMoment(keys, e.tune.kind === 'ending' ? { do: 'ending', which: e.tune.which, bar: e.bar, scene } : { do: 'theme', theme: e.tune.theme, form: e.tune.form, bar: e.bar, scene }).catch(() => {});
    }
  });
  const tap = (t: RoomTap) => {
    if (t.do === 'scene') void playScene(fromLine(t.id));
    else if (t.do === 'off') musicOff();
    else if (t.do === 'strength') void setStrength(t.strength);
    else if (t.do === 'effect') playEffect(t.id);
    else void playTune({ kind: 'ending', which: t.which });
  };
  const offLine = listenRoom(keys.id, keys.hostKey, (e) => {
    if (e.event === 'tap') tap(e.data);
    else if (e.event === 'here' && link.kind === 'on') set({ ...link, players: e.data.players });
    else if (e.event === 'closed') stop();
  }, (online) => { if (link.kind === 'on') set({ ...link, online }); if (online) { sent = ''; soon(); } });
  const rt = getRuntime();
  void rt.request({ type: 'deckTogether', sec: AHEAD_TOGETHER }).catch(() => {});
  void clock.sync(8).then(() => { ready = true; soon(); });
  const resync = setInterval(() => { void clock.sync(4).then(() => soon()); }, 60_000);
  // the audio clock and the page's drift apart over an evening
  let held = { scene: '' as string | null, startMs: 0 };
  const follow = setInterval(() => {
    const s = tableState();
    if (!s.scene || s.next) return;
    if (held.scene !== s.scene || Math.abs(held.startMs - s.startMs) > 200) held = { scene: s.scene, startMs: s.startMs };
    void rt.request({ type: 'deckFollow', startMs: held.startMs }).catch(() => {});
  }, 2000);
  end = () => { offTable(); offEvents(); offLine(); clearInterval(resync); clearInterval(follow); clearTimeout(timer); void rt.request({ type: 'deckTogether', sec: 0 }).catch(() => {}); };
}

const keep = (keys: Keys | null) => { try { if (keys) localStorage.setItem(KEY, JSON.stringify({ ...keys, share, at: Date.now() })); else localStorage.removeItem(KEY); } catch { /* private window: the link ends with the page */ } };

/** Opens the link. `from`: a person's own table plays for the others from its share link. */
export async function openLink(from?: { id: string; prefix: string }): Promise<void> {
  if (link.kind !== 'off') return;
  set({ kind: 'opening' });
  try {
    share = from ?? null;
    const keys = await openRoom(from?.id);
    keep(keys);
    set({ kind: 'on', keys, players: 0, online: true });
    start(keys);
    track('table-link');
  } catch { set({ kind: 'off', error: true }); }
}
function stop() { end?.(); end = null; keep(null); share = null; set({ kind: 'off' }); }
export async function closeLink(): Promise<void> { if (link.kind !== 'on') return; const { keys } = link; stop(); await closeRoom(keys).catch(() => {}); }

/** After a reload: the same link goes on, so nobody has to scan again. `prefix`: the table on this page (own tables). */
export async function resumeLink(prefix?: string): Promise<void> {
  if (link.kind !== 'off') return;
  try {
    const x = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Keys & { share: { id: string; prefix: string } | null; at: number }) | null;
    if (!x || Date.now() - x.at > KEEP_MS || (x.share ? x.share.prefix !== prefix : prefix !== undefined)) return;
    await getRoom(x.id);
    if (link.kind !== 'off') return;
    share = x.share;
    set({ kind: 'on', keys: { id: x.id, hostKey: x.hostKey, helperKey: x.helperKey }, players: 0, online: true });
    start({ id: x.id, hostKey: x.hostKey, helperKey: x.helperKey });
  } catch { /* closed meanwhile */ }
}
