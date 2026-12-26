// First sound fast, the part of it that acts: plays the starter the server sent, plays each step of the reply at the
// next bar line, puts the sound right at the end (the kept change plays on with no jump; a reply that gave nothing
// gives the sound back), and measures the two times. The chat calls it at five places (ChatPanel.tsx: begin,
// onEvent, turnEnded, kept / dropped, after); the rules are in fast.ts.
import { useRef, useState } from 'react';
import type { ChatEvent } from '@shawarma/shared';
import { fastActive, fastAsk, newRun, playable, soundingCode, soundTimes, timesLine, type FastRun, type SoundTimes } from './fast';
import { checkProblem } from './saveCheck';
import { getRuntime } from '../runtime/client';

/** What the app lends the chat for it (App.tsx): the player's bar-line swap, and whether it plays now. */
export interface FastPlayer {
  /** New code at the next bar line of what plays (`restart`: from the code's own start); from silence a plain play. */
  swap(code: string, restart: boolean): Promise<void>;
  isPlaying(): boolean;
  /** Filled by the chat: what the reply that runs has sounding (a Play after a pause plays it on, not the track's code). */
  sounding?: { current: (() => string | null) | null };
}

type Starter = Extract<ChatEvent, { type: 'starter' }>;
type Step = Extract<ChatEvent, { type: 'step' }>;
type Run = FastRun & {
  /** The reply ended: nothing more of it plays. */ over: boolean;
  /** The change the reply handed over (its proposal's id), when it did. */ finished: string | null;
  /** That change as it was kept (land), until the app has played it. */ kept: { id: string; code: string } | null;
};

const sendTimes = async (times: SoundTimes): Promise<void> => {
  try { await fetch('/api/me/sound-times', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(times), keepalive: true }); } catch { /* a number for the admin view: dropped */ }
};

export function useFastSound(d: { player?: FastPlayer; stop(): void; /** Hosted: the times go to the server. */ record: boolean }) {
  const deps = useRef(d);
  deps.current = d;
  const runRef = useRef<Run | null>(null);
  const [run, setRun] = useState<FastRun | null>(null);
  /** The line under the reply that made a new track: "First sound after N seconds. Finished in M seconds." */
  const [times, setTimes] = useState<{ id: string; line: string; first: string } | null>(null);
  const jobs = useRef<Promise<void>>(Promise.resolve());
  const newest = useRef<Step | null>(null);
  const show = () => setRun(runRef.current && { ...runRef.current });
  const job = (work: () => Promise<void>) => { jobs.current = jobs.current.then(work).catch(() => {}); };
  const playing = () => { try { return deps.current.player?.isPlaying() ?? false; } catch { return false; } };
  // what sounds because of the reply that runs, for the player's Play after a pause (App.tsx phonePlay)
  if (d.player?.sounding) d.player.sounding.current = () => { const r = runRef.current; return soundingCode(r, !r || r.over); };

  /** The sound goes back to the truth: a new track that got no reply is silent again, a track being changed plays as it was. */
  const giveBack = (r: Run) => {
    if (!deps.current.player || !fastActive(r) || !playing()) return;
    if (r.newTrack) deps.current.stop();
    else if (r.sounding !== null && r.sounding !== r.before) void deps.current.player.swap(r.before, false).catch(() => {});
  };

  return {
    /** What plays of the reply that runs (for the wait), and the times line. */
    run, times,
    /** A request goes out. Returns what to ask the server for. */
    begin(o: { sentAt: number; newTrack: boolean; before: string }): { starter?: true; steps?: true } {
      runRef.current = { ...newRun(o), over: false, finished: null, kept: null };
      newest.current = null;
      setTimes(null);
      show();
      // a starter only for a new track; steps when they can sound; nothing before an iPhone's first tap (fast.ts fastAsk)
      let needsTap = false;
      try { needsTap = getRuntime().soundNeedsTap(); } catch { needsTap = false; }
      return fastAsk({ hasPlayer: Boolean(deps.current.player), newTrack: o.newTrack, playing: playing(), needsTap });
    },
    /** A stream event of the reply; `current`: the track's code now, without what the reply wrote into the editor. */
    onEvent(e: ChatEvent, current: () => string): void {
      const r = runRef.current;
      const p = deps.current.player;
      if (!r || r.over || !p) return;
      if (e.type === 'starter') {
        if (!r.newTrack || r.starter) return;
        const { type: _, ...starter } = e as Starter;
        r.starter = starter;
        // an iPhone before its first tap on a Play: no sound can start, and nothing here says one did
        if (getRuntime().soundNeedsTap()) { show(); return; }
        job(async () => {
          if (runRef.current !== r || r.over) return;
          await p.swap(starter.code, true);
          if (runRef.current !== r) return;
          r.starterPlaying = true;
          r.starterAt = Date.now();
          r.firstSoundAt ??= r.starterAt;
          show();
        });
      } else if (e.type === 'step') {
        newest.current = e;
        job(async () => {
          if (runRef.current !== r || r.over || newest.current !== e) return;   // ended, or a newer step waits
          if (!playing()) return;   // the person stopped the sound, or it never started: a step never starts it
          const play = playable(e, current());
          if (!play) return;
          // the server checked the step's own code; with the person's edits in it, it is checked as a kept change is
          if (play.own && (await checkProblem(play.code))) return;
          if (runRef.current !== r || r.over || !playing()) return;
          await p.swap(play.code, r.newTrack && r.starterPlaying && r.steps.length === 0);
          if (runRef.current !== r) return;
          r.sounding = play.code;
          r.steps = [...r.steps, { n: e.n, summary: e.summary, at: Date.now() }];
          r.firstSoundAt ??= Date.now();
          show();
        });
      }
    },
    /** The reply ended. `finished`: the change it handed over (it is kept next, see `kept`); without one the sound goes back. */
    turnEnded(finished: string | null): void {
      const r = runRef.current;
      if (!r || r.over) return;
      r.over = true;
      r.finished = finished;
      if (!finished) { job(async () => giveBack(r)); runRef.current = null; }
      show();
    },
    /** The reply's change was kept as `code`. `playsAtEnd`: the app plays it as it lands (the sound is not locked). */
    kept(id: string, code: string, playsAtEnd: boolean): void {
      const r = runRef.current;
      if (!r || !r.over || r.kept || r.finished !== id) return;
      r.kept = { id, code };
      const t = soundTimes(r, Date.now(), playsAtEnd);
      if (deps.current.record) void sendTimes(t);
      const line = r.newTrack && fastActive(r) ? timesLine(t) : null;
      if (line) setTimes({ id, ...line });
    },
    /** The reply's change could not be kept (it does not play, or the person edited the same lines): the sound goes back. */
    dropped(id: string): void {
      const r = runRef.current;
      if (!r || !r.over || r.kept || r.finished !== id) return;
      runRef.current = null;
      job(async () => giveBack(r));
      show();
    },
    /**
     * The app is about to play the kept change `id` as it lands. True: this did it (the change plays on at the next
     * bar line, from the place the track is at; or it is what sounds already). False: play it as always.
     */
    after(id: string): boolean {
      const r = runRef.current;
      if (!r || r.kept?.id !== id) return false;
      runRef.current = null;
      show();
      const p = deps.current.player;
      if (!p || !fastActive(r) || !playing()) return false;
      const code = r.kept.code;
      if (r.sounding !== code) job(async () => { if (playing()) await p.swap(code, r.newTrack && r.steps.length === 0); });
      return true;
    },
    /** Another track is on screen: nothing of the old one's reply plays or shows. */
    reset(): void {
      if (runRef.current) runRef.current.over = true;
      runRef.current = null;
      newest.current = null;
      setRun(null);
      setTimes(null);
    },
  };
}
