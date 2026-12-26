// The feeds' sweep: every 5 minutes, what the machines published or took down reaches the feed's MP3s and IndexNow. It
// reads what is public (never a hook in the machines), so nothing here can hold up or break a publish.
import { log } from '../log';

export const SWEEP_MS = 5 * 60_000;

/** Runs `parts` one after the other now and every `everyMs`; a failing part is logged and the others still run. */
export function startSweep(parts: Record<string, () => Promise<unknown>>, everyMs = SWEEP_MS, firstMs = 60_000): () => void {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const [name, part] of Object.entries(parts)) await part().catch((e) => log.warn(`${name} sweep failed`, { err: e }));
    } finally { busy = false; }
  };
  const first = setTimeout(() => void run(), firstMs);
  const timer = setInterval(() => void run(), everyMs);
  first.unref(); timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
