// The visitor's own song on the home page (wireSong): its Play/Stop button follows the engine. The engine says
// "stopped" when a stop is done; on a slow phone that word can come after the visitor already tapped Play again
// (an example song stopped it, then Play). It must not turn the button back to "Play your song" while the song
// plays: the next tap would start the song again instead of stopping it (oneSound.spec.ts failed this way).
import { expect, test, vi } from 'vitest';

type Handler = (m?: unknown) => void;
/** The song engine as wireSong sees it: requests are held until the test answers them; events are sent by the test. */
function fakeEngine() {
  const on: Record<string, Handler[]> = {};
  const requests: { type: string; done: () => void }[] = [];
  return {
    requests,
    emit: (type: string, m?: unknown) => { for (const fn of on[type] ?? []) fn(m); },
    rt: {
      on: (type: string, fn: Handler) => { (on[type] ??= []).push(fn); },
      setPrecheck: () => {},
      primeOver: () => {},
      soundNeedsTap: () => false,
      request: (req: { type: string }) => new Promise<void>((done) => { requests.push({ type: req.type, done }); }),
    },
  };
}
const engine = fakeEngine();
vi.mock('../runtime/client', () => ({ getRuntime: () => engine.rt, setSoundPacks: () => {} }));

/** The song block: the play button, its words and the Keep button. */
function fakeSong() {
  const clicks: (() => unknown)[] = [];
  const attrs: Record<string, string> = { 'aria-label': 'Play your track' };
  const play = {
    dataset: {} as Record<string, string>,
    setAttribute: (k: string, v: string) => { attrs[k] = v; },
    addEventListener: (_t: string, fn: () => unknown) => { clicks.push(fn); },
  };
  const parts: Record<string, unknown> = { '[data-try-play]': play, '[data-try-status]': { textContent: '' }, '[data-try-keep]': { addEventListener: () => {} } };
  return { el: { querySelector: (s: string) => parts[s], hasAttribute: () => false } as unknown as HTMLElement, label: () => attrs['aria-label'], tap: () => Promise.all(clicks.map((fn) => fn())) };
}

const settle = () => new Promise((ok) => setTimeout(ok, 0));

test('a late "stopped" from an earlier stop does not turn the button back while the song starts again', async () => {
  const { wireSong } = await import('./tryBox');
  const { claimSound } = await import('../audio/oneSound');
  const win = Object.assign(new EventTarget(), {
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    umami: { track: () => {} },
  }) as unknown as Window;
  const song = fakeSong();
  wireSong(win, song.el, { id: 'abc123def456', request: 'calm piano', code: 'note("c")' }, undefined);

  await song.tap();
  await settle();
  expect(engine.requests.at(-1)?.type).toBe('play');
  engine.requests.at(-1)!.done();
  engine.emit('started');
  expect(song.label()).toBe('Stop your track');

  // an example song starts: this one is asked to stop; the engine's "stopped" is still on its way
  claimSound('listen', win);
  expect(engine.requests.at(-1)?.type).toBe('stop');
  expect(song.label()).toBe('Play your track');

  // the visitor taps Play again before that "stopped" arrives
  await song.tap();
  await settle();
  expect(engine.requests.at(-1)?.type).toBe('play');
  engine.emit('stopped');
  engine.requests.at(-1)!.done();
  engine.emit('started');
  await settle();
  expect(song.label()).toBe('Stop your track');

  // a stop the engine makes by itself (the song ended, an error) still shows
  engine.emit('stopped');
  expect(song.label()).toBe('Play your track');
});

/** The box as installTryBox sees it, with the text `typed`: sends the form once, and says what Umami heard. */
/** The box as installTryBox sees it, sent once. `chip`: the tap was on that one-tap request; `ready`: "Make it mine" put that sentence in the box. */
async function makeFrom(typed: string, prefilled = '', o: { chip?: { id: string; text: string; asks?: string[] }; ready?: string; fallbackTo?: string } = {}) {
  const { installTryBox } = await import('./tryBox');
  const noop = () => {};
  const sent: [string, unknown][] = [];
  const posted: unknown[] = [];
  const onSubmit: ((e: { preventDefault(): void; submitter?: unknown }) => unknown)[] = [];
  const el = { addEventListener: noop, removeEventListener: noop };
  const attrs: Record<string, string> = {};
  const input = { ...el, value: typed, defaultValue: prefilled, placeholder: 'Calm piano for studying', dataset: { ...(o.ready ? { tryReady: o.ready } : {}), ...(o.fallbackTo ? { tryDefault: o.fallbackTo } : {}) } as Record<string, string> };
  const form = {
    hidden: false, hasAttribute: (k: string) => k in attrs, insertAdjacentHTML: noop,
    setAttribute: (k: string, v: string) => { attrs[k] = v; }, getAttribute: (k: string) => attrs[k] ?? null, removeAttribute: (k: string) => { delete attrs[k]; },
    addEventListener: (type: string, fn: (e: { preventDefault(): void }) => unknown) => { if (type === 'submit') onSubmit.push(fn); },
    removeEventListener: (type: string, fn: unknown) => { if (type === 'submit') onSubmit.splice(onSubmit.indexOf(fn as never), 1); },
    querySelector: (s: string) => (s === 'textarea' ? input : { ...el, textContent: '' }),
  };
  const slot = { dataset: {} as Record<string, string>, innerHTML: '', querySelector: (s: string) => (s === '[data-try]' ? form : null) };
  const win = {
    location: { pathname: '/', search: '' }, document: { readyState: 'complete' }, navigator: { userAgent: 'x' }, addEventListener: noop,
    umami: { track: (e: string, d: unknown) => { sent.push([e, d]); } },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    fetch: (url: string, init?: { method?: string; body?: string }) => {
      const post = url === '/api/try' && init?.method === 'POST';
      if (post) posted.push(JSON.parse(init!.body!));
      return Promise.resolve({ ok: true, json: () => Promise.resolve(post ? { fallback: true } : { available: true }) });
    },
  };
  const doc = { defaultView: win, visibilityState: 'hidden', addEventListener: noop, removeEventListener: noop, querySelector: (s: string) => (s === '[data-try-slot]' ? slot : null) };
  await installTryBox(doc as unknown as Document);
  const chipEl = o.chip && { textContent: o.chip.text, dataset: { tryChip: o.chip.id, ...(o.chip.asks ? { tryAsks: JSON.stringify(o.chip.asks) } : {}) } };
  await onSubmit[0]({ preventDefault: noop, submitter: chipEl && { closest: () => chipEl } });
  return Object.assign(sent.filter(([e]) => e === 'make-song'), { posted, box: input.value });
}

// the home page's first view: the box is empty, with three one-tap requests in it
test('a tap on a one-tap request fills the box with its words, makes that track and counts which chip', async () => {
  const made = await makeFrom('', '', { chip: { id: 'boss', text: 'Boss fight' }, fallbackTo: 'Lofi to study' });
  expect(made.box).toBe('Boss fight');
  expect(made.posted).toEqual([{ request: 'Boss fight' }]);
  expect([...made]).toEqual([['make-song', { from: 'chip', chip: 'boss' }]]);
  // over words the visitor typed first: the chip wins, it is what was tapped
  const over = await makeFrom('sad oud', '', { chip: { id: 'lofi', text: 'Lofi to study' } });
  expect(over.posted).toEqual([{ request: 'Lofi to study' }]);
});

test('"Surprise me" makes a track at once from one of the three requests, counted as its chip', async () => {
  const asks = ['Lofi to study', 'Boss fight', 'Khaleeji groove'];
  const made = await makeFrom('', '', { chip: { id: 'surprise', text: 'Surprise me', asks } });
  expect(made.posted).toHaveLength(1);
  expect(asks).toContain((made.posted[0] as { request: string }).request);
  expect(made.box).toBe((made.posted[0] as { request: string }).request);
  expect([...made]).toEqual([['make-song', { from: 'chip', chip: 'surprise' }]]);
});

test('an empty box makes the first one-tap request, never the hint in the placeholder', async () => {
  const made = await makeFrom('  ', '', { fallbackTo: 'Lofi to study' });
  expect(made.posted).toEqual([{ request: 'Lofi to study' }]);
  expect([...made]).toEqual([['make-song', { from: 'example' }]]);
});

test('a ready track\'s sentence sent as it is counts as ready; changed first, as typed', async () => {
  expect([...await makeFrom('boss fight for my game, fast strings', '', { ready: 'boss fight for my game, fast strings' })]).toEqual([['make-song', { from: 'ready' }]]);
  expect([...await makeFrom('boss fight for my game, slow strings', '', { ready: 'boss fight for my game, fast strings' })]).toEqual([['make-song', { from: 'typed' }]]);
});

test('make-song says whether the words were typed or the example in the box', async () => {
  expect([...await makeFrom('sad oud')]).toEqual([['make-song', { from: 'typed' }]]);
  expect([...await makeFrom('   ')]).toEqual([['make-song', { from: 'example' }]]);
});

// a "Made for" page's box holds its own request: sent as it
// is, that is the example, not words the visitor typed
test('make-song counts the request already in the box as the example, and a change to it as typed', async () => {
  expect([...await makeFrom('Darbuka groove in Hijaz', 'Darbuka groove in Hijaz')]).toEqual([['make-song', { from: 'example' }]]);
  expect([...await makeFrom('Darbuka groove in Hijaz, faster', 'Darbuka groove in Hijaz')]).toEqual([['make-song', { from: 'typed' }]]);
});
