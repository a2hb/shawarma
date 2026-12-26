// "Pass the track", the maker's side: the friends' versions of the open track that were sent back, and the maker's
// answer to each. One small store outside React, because three places show it: the card in the track's chat
// (FriendCard, mounted by ChatPanel in one line), the two versions side by side in the laptop's Track panel and the
// bar docked on a phone's message box (FriendCompare, mounted by App), and the dots in My tracks.
//  - "Before" plays the maker's track as it is in the editor; "Theirs" plays the friend's version. Nothing is saved
//    by listening.
//  - "Keep theirs" saves the friend's code as a new version of the track (the server's normal version path; the
//    maker's unsaved edits are saved as their own version first, as before any kept change), so History can restore
//    the one before, and the card offers Undo. It costs no free change: no AI is called.
//  - "Keep mine" and "Report" take the version off the list. "Later" hides the compare for this visit only.
import { useSyncExternalStore } from 'react';
import type { VersionMeta } from '@shawarma/shared';
import { answerFriendVersion, friendVersionDots, keepFriendVersion, listFriendVersions, markFriendVersionsSeen, saveProject, type FriendVersion } from '../api';
import { getRuntime } from '../runtime/client';
import { track } from '../seo/track';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';

/** What the store needs from the editor (ChatPanel's own props carry all of it). */
export interface FriendHost {
  getCode(): string;
  getSavedCode(): string | null;
  applyCode(code: string): void;
  onSaved(code: string): void;
  play(code: string): Promise<void>;
  stopPlayback(): void;
  /** The maker's unsaved edits from last time are on offer for this track (App's draft banner): a save would drop them without a word. */
  holdLanding?: boolean;
}

export interface FriendState {
  projectId: string | null;
  versions: FriendVersion[];
  /** Versions on offer beyond the ones listed. */
  more: number;
  /** The version being compared (the newest until another is picked). */
  pick: string | null;
  playing: 'mine' | 'theirs' | null;
  /** Hidden for this visit ("Later"). */
  later: boolean;
  busy: boolean;
  error: string | null;
  /** What was just answered, for the card's last line: kept theirs (with the code before, for Undo), kept mine, reported, undone. */
  done: { what: 'theirs'; before: string; n: number | null } | { what: 'mine' | 'reported' | 'undone' } | null;
  /** The maker's tracks (by id) with versions they have not seen: the dots in My tracks. */
  dots: Record<string, number>;
}

const EMPTY: FriendState = { projectId: null, versions: [], more: 0, pick: null, playing: null, later: false, busy: false, error: null, done: null, dots: {} };
let state: FriendState = EMPTY;
const listeners = new Set<() => void>();
const set = (next: Partial<FriendState>) => { state = { ...state, ...next }; listeners.forEach((fn) => fn()); };
let host: FriendHost | null = null;
let onKept: ((v: VersionMeta) => void) | null = null;
/** A play started by this store is on its way, or began a moment ago: the runtime's `started` then is its own; any other is someone else's play. */
let starting = false;
let ownUntil = 0;
const OWN_MS = 1500;
let wired = false;
let loadSeq = 0;

function wire() {
  if (wired) return;
  wired = true;
  const rt = getRuntime();
  // another Play (the editor's, History's) took over: neither side of the compare is what plays now
  rt.on('started', () => { if (!starting && Date.now() > ownUntil && state.playing) set({ playing: null }); });
  rt.on('stopped', () => { if (state.playing) set({ playing: null }); });
}

export const friendState = () => state;
export function useFriend(): FriendState {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => listeners.delete(fn); }, friendState);
}
/** The version on offer that the compare is about, when one is. */
export const picked = (s: FriendState): FriendVersion | null => s.versions.find((v) => v.id === s.pick) ?? s.versions[0] ?? null;
/** The compare shows: a version is on offer for the open track and was not put off. */
export const friendOffer = (s: FriendState, projectId: string | null): boolean => Boolean(projectId && s.projectId === projectId && s.versions.length > 0 && !s.later);

export const friend = {
  attach(h: FriendHost, kept: (v: VersionMeta) => void) { host = h; onKept = kept; wire(); },
  /** The dots in My tracks (hosted, signed in). */
  async loadDots() {
    try { set({ dots: await friendVersionDots() }); } catch { /* a server before this release, or offline: no dots */ }
  },
  /** Opens a track: its versions on offer. Seeing them here is what takes the dot away. */
  async load(projectId: string | null) {
    const seq = ++loadSeq;
    set({ ...EMPTY, dots: state.dots, projectId });
    if (!projectId) return;
    try {
      const r = await listFriendVersions(projectId);
      if (seq !== loadSeq) return;
      set({ versions: r.versions, more: r.more, pick: r.versions[0]?.id ?? null });
      const unseen = r.versions.filter((v) => !v.seen).map((v) => v.id);
      if (unseen.length) {
        await markFriendVersionsSeen(projectId, unseen).catch(() => undefined);
        const { [projectId]: _, ...rest } = state.dots;
        set({ dots: rest });
      }
    } catch { /* a server before this release, a track never shared, or offline: nothing to show */ }
  },
  pick(id: string) { if (state.playing) host?.stopPlayback(); set({ pick: id, playing: null, error: null }); },
  stop() { host?.stopPlayback(); },
  /** The compare again, after "Later". */
  show() { set({ later: false }); },
  later() { if (state.playing) host?.stopPlayback(); set({ later: true, playing: null }); },
  /** Before / Theirs: plays that side, or stops it when it is the one playing. */
  async hear(which: 'mine' | 'theirs') {
    const v = picked(state);
    if (!host || !v) return;
    if (state.playing === which) { host.stopPlayback(); return; }
    starting = true;
    if (which === 'theirs') track('owner-heard-theirs');
    set({ error: null });
    try {
      await host.play(which === 'theirs' ? v.code : host.getCode());
      // a track that plays on with other code says no `started` again: the side is known from the play itself
      ownUntil = Date.now() + OWN_MS;
      set({ playing: which });
    } catch (e) {
      set({ playing: null, error: t('chat.playFailed', { error: appErrorText(e) }) });
    } finally { starting = false; }
  },
  async keepMine() { await answer('mine'); },
  async report() { await answer('report'); },
  async keepTheirs() {
    const v = picked(state);
    const id = state.projectId;
    if (!host || !v || !id || state.busy) return;
    // Restore or Discard comes first: keeping saves the track, and a save ends that offer
    if (host.holdLanding) { set({ error: t('chat.pass.draftFirst') }); return; }
    set({ busy: true, error: null });
    try {
      // the maker's unsaved edits become their own version first, so the friend's version sits on top of them
      const before = host.getCode();
      const saved = host.getSavedCode();
      if (saved !== null && before !== saved) { await saveProject(id, before, t('chat.pass.ownEdits')); host.onSaved(before); }
      const kept = await keepFriendVersion(id, v.id);
      host.onSaved(kept.code);
      host.applyCode(kept.code);
      onKept?.(kept.version);
      track('owner-kept-theirs');
      // what was playing was one of the two: the track is theirs now, and it plays on
      const left = state.versions.filter((x) => x.id !== v.id);
      set({ versions: left, pick: left[0]?.id ?? null, done: { what: 'theirs', before, n: kept.version.n ?? null }, busy: false });
      if (state.playing === 'mine') host.stopPlayback();
    } catch (e) {
      set({ busy: false, error: appErrorText(e) });
    }
  },
  /** Undo of "Keep theirs": the track as it was before, saved as a new version on top. */
  async undo() {
    const id = state.projectId;
    const done = state.done;
    if (!host || !id || state.busy || done?.what !== 'theirs') return;
    set({ busy: true, error: null });
    try {
      const v = await saveProject(id, done.before, t('chat.pass.undoMessage'));
      host.onSaved(done.before);
      host.applyCode(done.before);
      onKept?.(v);
      if (state.playing) host.stopPlayback();
      set({ done: { what: 'undone' }, busy: false });
    } catch (e) {
      set({ busy: false, error: appErrorText(e) });
    }
  },
};

async function answer(decision: 'mine' | 'report') {
  const v = picked(state);
  const id = state.projectId;
  if (!v || !id || state.busy) return;
  set({ busy: true, error: null });
  try {
    await answerFriendVersion(id, v.id, decision);
    if (decision === 'mine') track('owner-kept-mine');
    if (state.playing === 'theirs') host?.stopPlayback();
    const left = state.versions.filter((x) => x.id !== v.id);
    set({ versions: left, pick: left[0]?.id ?? null, done: { what: decision === 'mine' ? 'mine' : 'reported' }, busy: false });
  } catch (e) {
    set({ busy: false, error: appErrorText(e) });
  }
}
