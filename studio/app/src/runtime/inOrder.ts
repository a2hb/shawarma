/**
 * Runs the calls of `fn` one after the other, in the order they were made (each starts when the one before it
 * has settled). The engine's project-sample loads use it: two loads in flight (a fresh document's 'ready' and an
 * album export's next track) must not finish in the wrong order and leave the wrong track's sounds loaded.
 */
export function inOrder<A extends unknown[], R>(fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  let last: Promise<unknown> = Promise.resolve();
  return (...args: A) => {
    const run = last.then(() => fn(...args), () => fn(...args));
    last = run.catch(() => undefined);
    return run;
  };
}
