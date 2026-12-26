// The pre-flight check for a table's scenes (Safari has no process of its own for the player, so code is checked by the
// server first). The ready tables' code is ours and tested (check-service/src/readyTables.test.ts): it needs no server,
// so it plays with the network off. A scene of a person's own is its track's code with one line more: the track is checked.
import { getRuntime } from '../runtime/client';
import { READY } from './ready';
import { findScenes, sceneProgram } from '@shawarma/shared';

type Check = NonNullable<Parameters<ReturnType<typeof getRuntime>['setPrecheck']>[0]>;
let ours: Set<string> | null = null;
const bases = new Map<string, string>();
/** This scene's program is made from this track. */
export function sceneIsFrom(program: string, code: string): void { bases.set(program, code); if (bases.size > 200) bases.delete(bases.keys().next().value!); }

export function tableChecks(base: Check | null): Check {
  return async (code) => {
    ours ??= new Set(READY.flatMap((r) => findScenes(r.code).map((s) => sceneProgram(r.code, s))));
    if (ours.has(code)) return { hang: false };
    if (!base) return { hang: false, unchecked: true };
    return base(bases.get(code) ?? code);
  };
}
