// The tap controls at work (the player's Tempo, Key, Mute, Level and Sound; shared/trackTaps.ts makes the edits): the
// code changes at once, what plays follows at the next bar line (first the newest code only, however fast the taps
// come), and each tap is saved as a version named after it. Quick taps on one control ("faster, faster, faster") are one
// version. No AI, nothing counted. Solo is listening only: it never touches the code.
import { applyTap, soloPartCode, type TrackTap } from '@shawarma/shared';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';
import { RuntimeError } from '../runtime/errors';
import { uncheckedMessage } from '../runtime/client';

/** A tap waits this long for another on the same control before it is saved (a closed page keeps it as a draft). */
export const SAVE_AFTER_MS = 700;
/** Undo goes back this many taps. */
const STEPS_MAX = 50;

/** The code itself does not run. A server that could not be asked first (Safari then refuses every run) says nothing about the code. */
export const isCodeError = (e: unknown) => e instanceof RuntimeError && e.message !== uncheckedMessage();   // raw-ok: compared, never shown

export interface TapsHost {
  projectId(): string | null;
  getCode(): string;
  /** The code in the editor, as one undoable edit. */
  setCode(code: string): void;
  /** The code as last saved; null: nothing is stored yet. */
  savedCode(): string | null;
  onSaved(code: string): void;
  isPlaying(): boolean;
  /** Plays `code` from the next bar line, at the place the track is at. */
  swap(code: string): Promise<void>;
  /** What is wrong with code that does not run; null: it runs. */
  check(code: string): Promise<string | null>;
  save(projectId: string, code: string, message: string): Promise<void>;
  onError(message: string): void;
}
export interface TapsState {
  /** What Undo takes back; null: nothing to undo. */
  undo: string | null;
  /** The part heard alone. */
  solo: string | null;
}
export type TrackTaps = ReturnType<typeof createTrackTaps>;

interface Step { before: string; after: string; label: string }
interface Pending { id: string; key: string; code: string; message: string }

export function createTrackTaps(host: TapsHost) {
  let steps: Step[] = [];
  let solo: string | null = null;
  let pending: Pending | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> = Promise.resolve();
  /** The code the last queued save holds: what the next one is compared with. */
  let queued: string | null = null;
  let next: string | null = null;
  let swapping = false;
  let snapshot: TapsState = { undo: null, solo: null };
  const listeners = new Set<() => void>();

  const read = (): TapsState => {
    const top = steps.at(-1);
    const undo = top && top.after === host.getCode() ? top.label : null;
    if (undo !== snapshot.undo || solo !== snapshot.solo) snapshot = { undo, solo };
    return snapshot;
  };
  const changed = () => { read(); for (const l of listeners) l(); };

  const heard = (code: string) => (solo ? soloPartCode(code, solo) : code);
  async function replay(code: string) {
    if (!host.isPlaying()) return;
    next = heard(code);
    if (swapping) return;
    swapping = true;
    try {
      while (next !== null && host.isPlaying()) { const c: string = next; next = null; await host.swap(c); }
    } catch (e) { host.onError(appErrorText(e)); } finally { swapping = false; next = null; }
  }

  function enqueue(id: string, code: string, message: string) {
    queued = code;
    saving = saving.then(async () => {
      try {
        await host.save(id, code, message);
        if (host.projectId() === id) host.onSaved(code);
      } catch (e) {
        queued = null;
        host.onError(t('studio.app.saveFailed', { error: appErrorText(e) }));
      }
    });
  }
  /** Saves the tap that waits, if any. */
  function flush() {
    clearTimeout(timer);
    const p = pending;
    pending = null;
    if (p && p.code !== (queued ?? host.savedCode())) enqueue(p.id, p.code, p.message);
  }
  function keep(key: string, code: string, message: string) {
    const id = host.projectId();
    if (!id) return;
    if (pending && pending.key !== key) flush();
    pending = { id, key, code, message };
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_AFTER_MS);
  }
  /** The person's own unsaved edits are a version of their own, under the tap. */
  function keepOwnEdits(before: string) {
    const id = host.projectId();
    const saved = host.savedCode();
    if (id && saved !== null && !pending && before !== saved && before !== queued) enqueue(id, before, t('studio.taps.ownEdits'));
  }

  return {
    state: read,
    subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
    /** The code changed (a tap, a chat's change, typing): Undo is offered only over the tap's own code. */
    codeChanged: changed,
    tap(tap: TrackTap, label: string) {
      const before = host.getCode();
      const after = applyTap(before, tap);
      if (after === null || after === before) return;
      if (!pending && queued !== null && host.savedCode() === queued) queued = null;   // every save so far is in
      if (pending && pending.code !== before) flush();   // typed over since: the tap before is a version, then the typing
      keepOwnEdits(before);
      host.setCode(after);
      steps = [...steps.filter((_, i) => i > steps.length - STEPS_MAX), { before, after, label }];
      changed();
      void replay(after);
      const key = `${tap.kind}:${'part' in tap ? tap.part : ''}`;
      keep(key, after, label);
      void host.check(after).then((problem) => {
        if (problem === null) return;
        if (pending?.code === after) { pending = null; clearTimeout(timer); }
        if (host.getCode() === after) { host.setCode(before); steps = steps.filter((s) => s.after !== after); changed(); void replay(before); }
        host.onError(t('studio.taps.noChange'));
      });
    },
    undo() {
      const top = steps.at(-1);
      if (!top || top.after !== host.getCode()) return;
      steps = steps.slice(0, -1);
      host.setCode(top.before);
      changed();
      void replay(top.before);
      // (a tap that was never saved goes with its undo: the code is the saved one again)
      if (pending) { pending = null; clearTimeout(timer); }
      if (top.before !== (queued ?? host.savedCode())) keep('undo', top.before, t('studio.taps.undone', { what: top.label }));
    },
    solo(part: string | null) {
      if (part === solo) return;
      solo = part;
      changed();
      void replay(host.getCode());
    },
    /** Code to hear only (a sound tried in the picker; null: the track as it is). */
    hear(code: string | null) { return replay(code ?? host.getCode()); },
    /** The player starts a playback of its own: a swap that still waits for its turn would play over it. */
    started() { next = null; },
    heard,
    /** A track was opened (or closed): nothing of the one before stays. */
    opened() {
      flush();
      steps = []; solo = null; queued = null;
      changed();
    },
    flush,
  };
}
