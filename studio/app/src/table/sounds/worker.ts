// Makes the table's sounds away from the page's own thread, so a tap never waits for one (sounds/player.ts asks).
import { makeLoop } from './ambience';
import { makeEffect } from './effects';
import type { AmbienceId } from '../ambience/list';
import type { EffectId } from './effects';

export type Ask = { key: string; sr: number } & ({ kind: 'effect'; id: EffectId } | { kind: 'loop'; id: AmbienceId; at: number });
export type Made = { key: string; sr: number; ch: Float32Array<ArrayBuffer>[] };

const scope = self as unknown as { onmessage: ((e: MessageEvent<Ask>) => void) | null; postMessage(m: Made, t: Transferable[]): void };
scope.onmessage = (e) => {
  const a = e.data;
  const ch = (a.kind === 'effect' ? makeEffect(a.id, a.sr) : makeLoop(a.id, a.at, a.sr)) as Float32Array<ArrayBuffer>[];
  scope.postMessage({ key: a.key, sr: a.sr, ch }, ch.map((c) => c.buffer));
};
