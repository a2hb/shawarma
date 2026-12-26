// glide: each note slides in from the note before it (portamento), Shawarma's own effect (people asked the assistant
// for "a glide" and the engine had none). Plain JS so both the app's engine (app/src/strudel/setup.ts) and the check
// service's sandbox (check-service/src/sandbox/core.mjs, bare node) load the same code.
//
// superdough already bends a note's pitch with its pitch envelope (penv in semitones, pattack in seconds; samples,
// synths and the GM soundfonts all read it), but Strudel offers no way to say "from the last note". `.glide(t)`
// works that out per note: it looks back up to GLIDE_LOOKBACK cycles in the same pattern for the latest earlier
// note and sets penv to the step, so the note starts at the old pitch and reaches its own after t seconds.
// A note with no earlier note, the same note again, a sound with no pitch, and a pitch envelope set by hand are
// left alone. In a chord, each note slides from the nearest note of the chord before.

/** The effects Shawarma adds to Strudel, by method name, with the words people use for each. */
export const SHAWARMA_EFFECTS = { glide: ['glide', 'portamento', 'slide', 'pitch glide', 'pitch slide', 'pitch bend between notes'] };

/** How far back (in cycles) .glide() looks for the note before. */
export const GLIDE_LOOKBACK = 1;

/** Register `.glide(time)` on Strudel's patterns (`core` is @strudel/core). Safe to call more than once. */
export function installGlide(core) {
  const { Pattern, register, valueToMidi } = core;
  if (Pattern.prototype.glide?.shawarma) return;
  const pitch = (v) => {
    if (!v || typeof v !== 'object' || (v.note === undefined && typeof v.freq !== 'number')) return null;
    try { const m = valueToMidi(v); return Number.isFinite(m) ? m : null; } catch { return null; }
  };
  const glide = register('glide', (time, pat) => new Pattern((state) => {
    const haps = pat.query(state);
    const t = Number(time);
    if (!(t > 0)) return haps;
    // the song starts at cycle 0: nothing before it
    const span = state.span;
    const from = span.begin.sub(GLIDE_LOOKBACK);
    const earlier = [];
    for (const h of pat.query(state.setSpan(new span.constructor(from.valueOf() < 0 ? from.sub(from) : from, span.end)))) {
      const m = h.whole ? pitch(h.value) : null;
      if (m !== null) earlier.push({ at: h.whole.begin.valueOf(), m });
    }
    return haps.map((h) => {
      if (!h.whole || h.value?.penv !== undefined) return h;
      const m = pitch(h.value);
      if (m === null) return h;
      const begin = h.whole.begin.valueOf();
      let last = -Infinity;
      for (const e of earlier) if (e.at < begin && e.at > last) last = e.at;
      if (last === -Infinity) return h;
      let prev = null;
      for (const e of earlier) if (e.at === last && (prev === null || Math.abs(e.m - m) < Math.abs(prev - m))) prev = e.m;
      const step = m - prev;
      if (step === 0) return h;
      // psustain 1 holds the note's own pitch; a long prelease keeps the release tail from bending back
      return h.withValue((v) => ({ ...v, penv: step, pattack: t, psustain: 1, prelease: 10 }));
    });
  }), true, true);
  glide.shawarma = true;
  Pattern.prototype.glide.shawarma = true;
}
