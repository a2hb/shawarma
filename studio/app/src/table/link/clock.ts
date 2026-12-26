// The time the browsers at one table agree on: the server's. Each asks for it a few times and keeps the answer that
// came back fastest: half its way is the most it can be wrong by.
export interface Clock { /** Asks again; resolves with the offset (server minus this page, ms). */ sync(times?: number): Promise<number>; offset(): number; /** Half the fastest way there and back (ms): how far off it can be. */ within(): number }

export function createClock(ask: () => Promise<number>, now: () => number = () => Date.now(), wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => { setTimeout(r, ms); })): Clock {
  let kept: { offset: number; rtt: number }[] = [];
  const best = () => kept.reduce((a, b) => (b.rtt < a.rtt ? b : a), kept[0] ?? { offset: 0, rtt: Infinity });
  return {
    offset: () => best().offset,
    within: () => best().rtt / 2,
    async sync(times = 6) {
      const round: typeof kept = [];
      for (let i = 0; i < times; i++) {
        const a = now();
        const at = await ask().catch(() => NaN);
        const b = now();
        if (Number.isFinite(at)) round.push({ offset: at - (a + b) / 2, rtt: b - a });
        if (i < times - 1) await wait(120);
      }
      // the page's clock may have been set: a new round takes the old ones' place
      if (round.length) kept = round;
      return best().offset;
    },
  };
}
