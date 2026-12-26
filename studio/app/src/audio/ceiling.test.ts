import { expect, test } from 'vitest';
import { CEILING, KNEE, RANGE, ceilingCurve, createCeiling, routeThroughCeiling } from './ceiling';

/** A WaveShaperNode as the Web Audio spec defines it (oversample 'none'): linear interpolation over the curve. */
function shape(curve: Float32Array, x: number): number {
  const n = curve.length;
  const v = ((n - 1) / 2) * (x + 1);
  if (v <= 0) return curve[0];
  if (v >= n - 1) return curve[n - 1];
  const k = Math.floor(v), f = v - k;
  return (1 - f) * curve[k] + f * curve[k + 1];
}

/** Minimal offline graph: gain and waveshaper nodes, run sample by sample (what createCeiling builds). */
function fakeContext() {
  const links: [unknown, unknown][] = [];
  const node = <T extends object>(n: T) => Object.assign(n, {
    connect(to: unknown) { links.push([n, to]); },
    disconnect(to?: unknown) {
      const before = links.length;
      for (let i = links.length - 1; i >= 0; i--) if (links[i][0] === n && (to === undefined || links[i][1] === to)) links.splice(i, 1);
      if (to !== undefined && links.length === before) throw new Error('InvalidAccessError: not connected');
    },
  });
  const ctx = {
    destination: node({ kind: 'destination' }),
    createGain: () => node({ kind: 'gain', gain: { value: 1 } }),
    createWaveShaper: () => node({ kind: 'shaper', curve: null as Float32Array | null, oversample: 'x' }),
  };
  /** Runs one sample from `from` through the graph to the destination. */
  const run = (from: unknown, x: number): number => {
    let at = from, v = x;
    for (let hops = 0; hops < 10; hops++) {
      if (at === ctx.destination) return v;
      const next = links.find(([a]) => a === at)?.[1] as any;
      if (!next) throw new Error('not connected to the destination');
      if (next.kind === 'gain') v *= next.gain.value;
      if (next.kind === 'shaper') v = shape(next.curve, v);
      at = next;
    }
    throw new Error('loop');
  };
  return { ctx: ctx as unknown as BaseAudioContext, raw: ctx, links, run };
}

/** A loud mix like the visitor tracks that clipped (peaks up to +5.75 dBFS): bass, chord and drum hits. */
function loudMix(sec = 2, sr = 48000): Float32Array {
  const out = new Float32Array(sec * sr);
  const peakTarget = 10 ** (5.75 / 20);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const kick = Math.exp(-((t % 0.5) * 30)) * Math.sin(2 * Math.PI * 55 * t);
    out[i] = 0.6 * Math.sin(2 * Math.PI * 110 * t) + 0.4 * Math.sin(2 * Math.PI * 220 * 1.5 * t) + 0.9 * kick;
  }
  let peak = 0;
  for (const x of out) peak = Math.max(peak, Math.abs(x));
  for (let i = 0; i < out.length; i++) out[i] *= peakTarget / peak;
  return out;
}

test('a loud track rendered through the master chain never passes the ceiling, so it never clips', () => {
  const g = fakeContext();
  const master = { kind: 'master' };
  Object.assign(master, { connect(to: unknown) { g.links.push([master, to]); }, disconnect(to?: unknown) { const i = g.links.findIndex(([a, b]) => a === master && b === to); if (i < 0) throw new Error('no'); g.links.splice(i, 1); } });
  (master as any).connect(g.raw.destination);                     // superdough's own wiring: master -> speakers
  routeThroughCeiling(g.ctx, master as unknown as AudioNode, g.raw.destination as unknown as AudioNode);
  expect(g.links.filter(([a, b]) => a === master && b === g.raw.destination)).toHaveLength(0);   // no direct path left

  const mix = loudMix();
  let inPeak = 0, outPeak = 0;
  for (const x of mix) { inPeak = Math.max(inPeak, Math.abs(x)); outPeak = Math.max(outPeak, Math.abs(g.run(master, x))); }
  expect(20 * Math.log10(inPeak)).toBeCloseTo(5.75, 2);
  expect(outPeak).toBeLessThanOrEqual(CEILING + 1e-6);
  expect(outPeak).toBeGreaterThan(KNEE);                           // limited, not silenced
  // far past the curve's range: still the ceiling
  expect(Math.abs(g.run(master, 40))).toBeLessThanOrEqual(CEILING + 1e-6);
  expect(Math.abs(g.run(master, -40))).toBeLessThanOrEqual(CEILING + 1e-6);
});

test('below the knee the ceiling changes nothing (a normal track sounds as before)', () => {
  const g = fakeContext();
  const { input, output } = createCeiling(g.ctx);
  const out = output as any;
  out.connect(g.raw.destination);
  const source = { kind: 'source' };
  g.links.push([source, input]);
  let worst = 0;
  for (let i = 0; i <= 2000; i++) {
    const x = KNEE * (2 * i / 2000 - 1);
    worst = Math.max(worst, Math.abs(g.run(source, x) - x));
  }
  expect(worst).toBeLessThan(1e-6);
  expect(out.oversample).toBe('none');                             // no filter state: chunked renders stay exact
});

test('the curve is smooth, rising and odd: no step where the bend starts', () => {
  const c = ceilingCurve();
  for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1]);
  const mid = (c.length - 1) / 2;
  for (const k of [1, 100, 5000, mid]) expect(c[mid + k]).toBeCloseTo(-c[mid - k], 6);
  expect(c[c.length - 1]).toBeLessThanOrEqual(CEILING);
  expect(c[c.length - 1]).toBeGreaterThan(CEILING - 1e-3);         // +18 dBFS in: at the ceiling
  // slope stays at or under 1 everywhere (never louder than the input)
  const step = (2 * RANGE) / (c.length - 1);
  for (let i = 1; i < c.length; i++) expect((c[i] - c[i - 1]) / step).toBeLessThanOrEqual(1 + 1e-3);
});
