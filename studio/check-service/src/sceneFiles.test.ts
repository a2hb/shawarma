// A scene's download is the scene as it opens on the game table (shared/src/gameFiles.ts asSceneOpens), run for real.
import { afterAll, expect, test } from 'vitest';
import { asSceneOpens, gameScenes, loopOf } from '@shawarma/shared';
import { evaluateHeadless, onsets } from './sandbox/core.mjs';
import { stopSandbox } from './sandbox';
import { READY } from '../../app/src/table/ready';

afterAll(() => stopSandbox());
test('the files of a ready table: each scene at its own tempo, with no part of a higher strength', async () => {
  const { code } = READY[0];
  const scenes = gameScenes(code);
  expect(new Set(scenes.map((s) => s.cps)).size).toBeGreaterThan(3);
  for (const s of scenes) {
    const r = await evaluateHeadless(loopOf(asSceneOpens(code, s), s.start, s.cycles));
    expect(r.cps, s.title).toBeCloseTo(s.cps!, 4);
    const from = onsets(r.pattern, 0, 16, Date.now() + 60_000).haps.map((h: any) => h.value.heat?.[0] ?? 1);
    expect(from.length).toBeGreaterThan(20);
    expect(Math.max(...from), s.title).toBe(s.strength);
  }
}, 90_000);
