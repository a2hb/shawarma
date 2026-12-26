// WebKit plays out loud even headless (it ignores --mute-audio): every WebKit page and frame (the song runtime too)
// gets this init script. Whatever a live AudioContext connects to its destination goes through one zero-gain node
// per context instead, so analysers and the level meter still see the signal but nothing is heard; offline renders
// (exports) are untouched. Media elements play muted. `assertSilent` fails a test whose destination got a
// connection that is not silent. Chromium keeps --mute-audio (playwright.config.ts).
import { test as base, expect, webkit, type BrowserContext, type Page } from '@playwright/test';
import { launch } from './browsers';

/** Init script (runs in every frame before the page's own scripts). */
export function silenceAudio() {
  const w = window as unknown as { __silence?: { rerouted: number; leaks: number; gains: GainNode[] } };
  if (w.__silence || typeof AudioNode === 'undefined') return;
  const state = { rerouted: 0, leaks: 0, gains: [] as GainNode[] };
  w.__silence = state;
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...a: unknown[]) => unknown;
  const zeros = new WeakMap<BaseAudioContext, GainNode>();
  const zeroFor = (ctx: BaseAudioContext) => {
    let g = zeros.get(ctx);
    if (!g) {
      g = ctx.createGain();
      g.gain.value = 0;
      connect.call(g, ctx.destination);
      zeros.set(ctx, g);
      state.gains.push(g);
    }
    return g;
  };
  AudioNode.prototype.connect = function (this: AudioNode, target: unknown, ...rest: unknown[]) {
    if (target instanceof AudioDestinationNode && typeof AudioContext !== 'undefined' && target.context instanceof AudioContext) {
      const zero = zeroFor(target.context);
      if (this === zero) { state.leaks++; return connect.call(this, target, ...rest); }   // never reached: ours connects directly
      state.rerouted++;
      connect.call(this, zero, ...rest);
      return target;
    }
    return connect.call(this, target, ...rest);
  } as typeof AudioNode.prototype.connect;
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) { this.muted = true; return play.call(this); };
}

/** Every frame of the page: nothing reached a live destination except through a zero gain. */
export async function assertSilent(page: Page) {
  for (const frame of page.frames()) {
    const s = await frame.evaluate(() => {
      const st = (window as unknown as { __silence?: { rerouted: number; leaks: number; gains: GainNode[] } }).__silence;
      return st ? { installed: true, rerouted: st.rerouted, leaks: st.leaks, loud: st.gains.filter((g) => g.gain.value !== 0).length } : { installed: false, rerouted: 0, leaks: 0, loud: 0 };
    }).catch(() => null);   // a frame that went away
    if (!s) continue;
    expect(s.installed, `the silence script runs in ${frame.url()}`).toBe(true);
    expect(s.leaks + s.loud, `nothing audible in ${frame.url()}`).toBe(0);
  }
}

/**
 * E2E_PAGE_CLOCK=1 only: a Mac whose audio service is broken runs WebKit's sound clock at a fraction of real time,
 * so every test that waits for the music is slow or fails for no fault of the app. A live AudioContext never starts
 * its device here and its clock is the page's. Nothing is rendered: analysers read silence, and a context still
 * starts only from a tap. The real clock stays the default.
 */
export function pageClock() {
  const Real = window.AudioContext;
  if (!Real || (window as unknown as { __pageClock?: boolean }).__pageClock) return;
  (window as unknown as { __pageClock?: boolean }).__pageClock = true;
  type S = { state: AudioContextState; base: number; at: number; tapped: boolean };
  const states = new WeakMap<object, S>();
  const suspend = Real.prototype.suspend;
  const close = Real.prototype.close;
  const own = (name: 'state' | 'currentTime') => {
    for (let p: object | null = Real.prototype; p; p = Object.getPrototypeOf(p)) {
      const d = Object.getOwnPropertyDescriptor(p, name);
      if (d) return { on: p, get: d.get! };
    }
    throw new Error(name);
  };
  const now = (s: S) => (s.state === 'running' ? s.base + (performance.now() - s.at) / 1000 : s.base);
  const st = own('state');
  Object.defineProperty(st.on, 'state', { configurable: true, get(this: object) { return states.get(this)?.state ?? st.get.call(this); } });
  const ct = own('currentTime');
  Object.defineProperty(ct.on, 'currentTime', { configurable: true, get(this: object) { const s = states.get(this); return s ? now(s) : ct.get.call(this); } });
  const set = (c: AudioContext, to: AudioContextState) => {
    const s = states.get(c);
    if (!s || s.state === to || s.state === 'closed') return;
    s.base = now(s); s.at = performance.now(); s.state = to;
    queueMicrotask(() => c.dispatchEvent(new Event('statechange')));
  };
  const tapped = () => (navigator as unknown as { userActivation?: { isActive: boolean } }).userActivation?.isActive ?? true;
  const waiting = new WeakMap<object, (() => void)[]>();
  Real.prototype.resume = function (this: AudioContext) {
    const s = states.get(this);
    if (s && (s.tapped ||= tapped())) { set(this, 'running'); for (const go of waiting.get(this) ?? []) go(); waiting.delete(this); return Promise.resolve(); }
    return new Promise<void>((go) => { waiting.set(this, [...(waiting.get(this) ?? []), go]); });
  };
  Real.prototype.suspend = function (this: AudioContext) { set(this, 'suspended'); return Promise.resolve(); };
  Real.prototype.close = function (this: AudioContext) { set(this, 'closed'); return close.call(this); };
  window.AudioContext = new Proxy(Real, {
    construct(target, args) {
      const c = Reflect.construct(target, args, target) as AudioContext;
      suspend.call(c).catch(() => {});   // the device never starts
      const t = tapped();
      states.set(c, { state: t ? 'running' : 'suspended', base: 0, at: performance.now(), tapped: t });
      return c;
    },
  });
}

/** For specs that make their own WebKit contexts. */
export async function silenceContext(context: BrowserContext) {
  await context.addInitScript(silenceAudio);
  if (process.env.E2E_PAGE_CLOCK === '1' && context.browser()?.browserType().name() === 'webkit') await context.addInitScript(pageClock);
}

/** `test` for WebKit specs: the run's one WebKit, every context silenced, every page checked at the end. */
export const test = base.extend<{ silentCheck: void }>({
  browser: [async ({}, use) => { const browser = await launch(webkit); await use(browser); await browser.close(); }, { scope: 'worker' }],
  context: async ({ context }, use) => { await silenceContext(context); await use(context); },
  silentCheck: [async ({ page }, use) => { await use(); await assertSilent(page); }, { auto: true }],
});
export { expect };
