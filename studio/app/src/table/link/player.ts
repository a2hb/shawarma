// The players' side: this browser plays what the host's says, at the same bar, by the shared clock. Joined late, it
// comes in at the right place; the connection gone, the scene that plays goes on.
import { findScenes } from '@shawarma/shared';
import { getRuntime } from '../../runtime/client';
import { getSharedSong } from '../../songs/api';
import { AMBIENCES } from '../ambience/list';
import { sceneIsFrom } from '../checks';
import { codeView, readyView, NO_AMB } from '../doc';
import { isReadyId } from '../ready';
import { knownScene, knowScenes, musicOff, playEffect, playScene, playTune, setFaders, setMix, setStrength, tableState, takeAmbience } from '../store';
import { askClock, type RoomMoment, type RoomState } from './api';
import { createClock } from './clock';

export function createFollower(share: string | null) {
  const clock = createClock(askClock);
  let on = false, want: RoomState | null = null, done: RoomState | null = null;
  let volume = 0.8;
  let own: Promise<void> | null = null;
  // a person's own table: its scenes come from the shared track
  const know = async (scene: string) => {
    const table = scene.split('/')[0];
    if (isReadyId(table)) { knowScenes(readyView(table).scenes); return; }
    if (share) await (own ??= getSharedSong(share).then((s) => { const v = codeView(`shared:${share}`, '', s.code); for (const x of v.scenes) sceneIsFrom(x.code, s.code); if (findScenes(s.code).length) knowScenes(v.scenes); }));
  };
  const local = (ms: number) => ms - clock.offset();
  const levels = () => { setMix({ level: volume, drumsOff: want?.drumsOff ?? false, dark: want?.dark ?? false }); setFaders({ ambience: volume * 0.9, effects: volume }); };

  async function apply() {
    if (!on) return;
    const s = want, was = done;
    done = s;
    if (!s) { if (was?.scene) musicOff(); takeAmbience(NO_AMB); return; }
    if (!was || was.drumsOff !== s.drumsOff || was.dark !== s.dark) levels();
    if (AMBIENCES.some((a) => (s.amb[a] ?? 0) !== (was?.amb[a] ?? 0))) takeAmbience(s.amb);
    if (!s.scene) { if (was?.scene) musicOff(); return; }
    if (was?.scene === s.scene && Math.abs(was.startMs - s.startMs) < 200) {
      const step = s.strengths.at(-1);
      const before = was.strengths.at(-1);
      if (step && (step.bar !== before?.bar || step.strength !== before.strength)) void setStrength(step.strength, step.bar);
      return;
    }
    await know(s.scene).catch(() => {});
    if (want?.scene !== s.scene) return;
    await playScene(s.scene, { startMs: local(s.startMs), strengths: s.strengths.length ? s.strengths : [{ bar: 0, strength: 2 }] });
  }
  const follow = setInterval(() => { const s = tableState(); if (on && done?.scene && s.scene === done.scene && !s.next && !s.starting) void getRuntime().request({ type: 'deckFollow', startMs: local(done.startMs) }).catch(() => {}); }, 2000);
  const resync = setInterval(() => { void clock.sync(4); }, 60_000);
  const synced = clock.sync(8);
  // the first sounds of every scene of the board, one scene after the other, so a change is heard on its bar line
  let soon: string[] = [], loading = false;
  async function loadAll() {
    if (!on || loading) return;
    loading = true;
    while (soon.length) {
      const id = soon.shift()!;
      await know(id).catch(() => {});
      const s = knownScene(id);
      if (s) await getRuntime().request({ type: 'deckLoad', code: s.code, cpm: s.cpm, opens: s.opens }).catch(() => {});
    }
    loading = false;
  }
  return {
    load(ids: readonly string[]) { soon = [...ids]; void loadAll(); },
    /** Gets the names of these scenes (a helper's board). */
    know: async (ids: readonly string[]) => { for (const x of new Set(ids.map((i) => i.split('/')[0]))) await know(`${x}/`).catch(() => {}); },
    async join() { on = true; levels(); await synced; done = null; await apply(); void loadAll(); },
    leave() { on = false; done = null; musicOff(0.5); takeAmbience(NO_AMB); },
    state(s: RoomState | null) { want = s; void synced.then(apply); },
    moment(m: RoomMoment) {
      if (!on) return;
      if (m.do === 'effect') playEffect(m.id, false);
      else if (m.scene === (done?.scene ?? null)) void playTune(m.do === 'ending' ? { kind: 'ending', which: m.which } : { kind: 'theme', theme: m.theme, form: m.form }, m.bar);
    },
    volume(v: number) { volume = v; if (on) levels(); },
    clock,
    stop() { clearInterval(follow); clearInterval(resync); if (on) { musicOff(0.3); takeAmbience(NO_AMB); } },
  };
}
