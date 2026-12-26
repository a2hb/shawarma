// The try box's counts (server: POST /api/try/event -> source_visits try-<step>), measurement only: a box the server
// refused, the first focus on the box, the first letter typed. And a second request for the same phone's track (409
// "still being made") waits for that track instead of falling back to the sign-up.
import { expect, test } from 'vitest';

type Listener = (e: { preventDefault(): void; key?: string }) => unknown;

/** The box as installTryBox sees it; `get` answers GET /api/try, `post` answers POST /api/try. */
async function box(o: { get: object[]; post?: { status: number; body: object } }) {
  const { installTryBox } = await import('./tryBox');
  const noop = () => {};
  const steps: string[] = [];
  const posts: string[] = [];
  const formOn: Record<string, Listener[]> = {};
  const inputOn: Record<string, Listener[]> = {};
  const el = { addEventListener: noop, removeEventListener: noop };
  const input = {
    value: 'sad oud', placeholder: 'Calm piano for studying', dataset: {} as Record<string, string>,
    addEventListener: (type: string, fn: Listener) => { (inputOn[type] ??= []).push(fn); },
    removeEventListener: (type: string, fn: Listener) => { inputOn[type] = (inputOn[type] ?? []).filter((x) => x !== fn); },
  };
  const form = {
    hidden: false, setAttribute: noop, hasAttribute: () => false, getAttribute: () => null, removeAttribute: noop, insertAdjacentHTML: noop,
    addEventListener: (type: string, fn: Listener) => { (formOn[type] ??= []).push(fn); },
    removeEventListener: (type: string, fn: Listener) => { formOn[type] = (formOn[type] ?? []).filter((x) => x !== fn); },
    querySelector: (s: string) => (s === 'textarea' ? input : { ...el, textContent: '' }),
  };
  const slot = { dataset: {} as Record<string, string>, innerHTML: '', firstElementChild: null, querySelector: (s: string) => (s === '[data-try]' ? form : null) };
  const gets = [...o.get];
  const win = {
    location: { pathname: '/', search: '' }, document: { readyState: 'complete' }, navigator: { userAgent: 'x' }, addEventListener: noop,
    umami: { track: noop },
    setTimeout: (fn: () => void) => { fn(); return 0; },
    matchMedia: () => ({ matches: false }),
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    fetch: (url: string, init?: { method?: string; body?: string }) => {
      const answer = (status: number, body: object) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
      if (url === '/api/try/event') { steps.push(JSON.parse(init!.body!).step); return answer(200, { ok: true }); }
      if (url === '/api/try' && init?.method === 'POST') { posts.push('POST'); return answer(o.post?.status ?? 200, o.post?.body ?? { fallback: true }); }
      if (url === '/api/try') { posts.push('GET'); return answer(200, gets.length > 1 ? gets.shift()! : gets[0]); }
      return answer(404, {});
    },
  };
  const doc = { defaultView: win, visibilityState: 'hidden', addEventListener: noop, removeEventListener: noop, querySelector: (s: string) => (s === '[data-try-slot]' ? slot : null) };
  await installTryBox(doc as unknown as Document);
  const fire = (on: Record<string, Listener[]>, type: string) => Promise.all((on[type] ?? []).map((fn) => fn({ preventDefault: noop })));
  return { steps, posts, slot, fire: (type: string) => fire(type === 'input' ? inputOn : formOn, type), submit: () => fire(formOn, 'submit') };
}

test('a box the server refused is counted once', async () => {
  const b = await box({ get: [{ available: false }] });
  expect(b.steps).toEqual(['refused']);
});

test('the first focus and the first letter typed are counted once each, not at every key', async () => {
  const b = await box({ get: [{ available: true }] });
  expect(b.steps).toEqual(['box']);
  await b.fire('focusin');
  await b.fire('focusin');
  await b.fire('input');
  await b.fire('input');
  await b.fire('input');
  expect(b.steps).toEqual(['box', 'focus', 'typed']);
});

test('"still being made" (a second request for the same phone) waits for that track instead of the sign-up', async () => {
  const song = { id: 'abc123def456', request: 'sad oud', code: 'note("c")' };
  const b = await box({ get: [{ available: true }, { available: false, song }], post: { status: 409, body: { error: 'Your track is still being made.', code: 'busy' } } });
  // (showing the track needs a real page: only the asking is checked here)
  await b.submit().catch(() => {});
  // the box was offered (GET), the request sent once (POST), then the phone's track asked for (GET), not sent again
  expect(b.posts).toEqual(['GET', 'POST', 'GET']);
});
