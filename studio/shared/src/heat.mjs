// heat: at which strength of a scene a part plays. A scene on the table has four strengths: 1 calm, 2 tense, 3
// fight, 4 desperate. `.heat(3)` on a part says "from fight up"; `.heat(1, 2)` says "calm and tense only"; a part
// with no heat plays at every strength. The table drops the notes whose strength is not asked for, on the bar line
// (shared/band.ts); a plain Play of the track plays every part. Plain JS, as glide.mjs, so the app's engine and the
// check service's sandbox load the same code.

export const HEAT_MIN = 1;
export const HEAT_MAX = 4;
const step = (n, or) => { const x = Math.round(Number(n)); return Number.isFinite(x) ? Math.min(HEAT_MAX, Math.max(HEAT_MIN, x)) : or; };

/** Register `.heat(from, to)` on Strudel's patterns (`core` is @strudel/core). Safe to call more than once. */
export function installHeat(core) {
  const { Pattern } = core;
  if (Pattern.prototype.heat?.shawarma) return;
  // a part inside a marked group keeps its own mark
  Pattern.prototype.heat = function (from, to = HEAT_MAX) {
    const a = step(from, HEAT_MIN);
    const heat = [a, Math.max(a, step(to, HEAT_MAX))];
    return this.withValue((v) => (v && typeof v === 'object' && !Array.isArray(v) ? { ...v, heat: v.heat ?? heat } : v));
  };
  Pattern.prototype.heat.shawarma = true;
}
