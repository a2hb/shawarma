// The change row of the visitor's own track (tryBox.ts wireChange): a chip or typed words ask the server for the
// track's ONE free change; the row shows it being made, then that it is used. The server holds the rule; the page
// only sends one request at a time and shows what comes back.
import { expect, test, vi } from 'vitest';

vi.mock('../runtime/client', () => ({ getRuntime: () => ({}), setSoundPacks: () => {} }));

type Fn = (e: { preventDefault(): void }) => unknown;
/** The change row as wireChange sees it: three chips and the small form while it is open. */
function row(state = 'open') {
  const chips = ['faster', 'bass', 'darker'].map((id) => ({ dataset: { changeChip: id }, on: [] as Fn[], addEventListener(_t: string, fn: Fn) { this.on.push(fn); } }));
  const input = { value: '', focus: () => {}, blur: () => {} };
  const error = { textContent: '' };
  const form = { on: [] as Fn[], addEventListener(_t: string, fn: Fn) { this.on.push(fn); }, querySelector: () => input };
  const box = {
    dataset: { changeState: state } as Record<string, string>, innerHTML: '',
    querySelectorAll: () => (box.dataset.changeState === 'open' ? chips : []),
    querySelector: (s: string) => (box.dataset.changeState !== 'open' ? null : s === '[data-change-form]' ? form : s === '[data-change-error]' ? error : null),
  };
  const el = { querySelector: (s: string) => (s === '[data-change]' ? box : null), isConnected: false } as unknown as HTMLElement;
  return { el, box, chips, form, input, error, tap: (i: number) => chips[i].on.at(-1)!({ preventDefault() {} }), submit: () => form.on.at(-1)!({ preventDefault() {} }) };
}
/** A window whose fetch answers the change request with `answers`, in turn. */
function page(answers: { status: number; body: object }[]) {
  const posts: { url: string; body: unknown }[] = [];
  const win = {
    fetch: async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method !== 'POST') return { ok: true, json: async () => ({ available: false }) };
      posts.push({ url, body: JSON.parse(init.body ?? '{}') });
      const a = answers.shift() ?? { status: 500, body: {} };
      return { ok: a.status < 400, status: a.status, json: async () => a.body };
    },
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    umami: { track: () => {} },
    location: { pathname: '/', search: '' },
  } as unknown as Window;
  return { win, posts };
}
const song = () => ({ id: 'abc123def456', request: 'slow tavern music', code: 'setcpm(30)' });
const settle = () => new Promise((ok) => setTimeout(ok, 5));

test('a chip asks for the change by its id; the row then says what changed and that the free change is used', async () => {
  const { wireChange } = await import('./tryBox');
  const r = row();
  const { win, posts } = page([{ status: 200, body: { song: { ...song(), code: 'setcpm(40)' }, change: { left: false, chip: 'faster', text: 'Make it faster' } } }]);
  const got: { song: { code: string } }[] = [];
  wireChange(win, r.el, song(), { changed: (next) => got.push(next) });
  void r.tap(0);
  // while it is made: the row says so, with no chips to tap
  await Promise.resolve();
  expect(r.box.dataset.changeState).toBe('busy');
  expect(r.box.innerHTML).toContain('Changing your track');
  await settle();
  expect(posts).toEqual([{ url: '/api/try/abc123def456/change', body: { chip: 'faster' } }]);
  expect(r.box.dataset.changeState).toBe('used');
  expect(r.box.innerHTML).toContain('Changed: faster');
  expect(r.box.innerHTML).toContain('Free change used');
  expect(got.map((g) => g.song.code)).toEqual(['setcpm(40)']);
});

test('typed words go as words (3 to 200 letters); fewer ask for more and send nothing', async () => {
  const { wireChange } = await import('./tryBox');
  const r = row();
  const { win, posts } = page([{ status: 200, body: { song: { ...song(), code: 'x' }, change: { left: false, chip: null, text: 'more drums' } } }]);
  wireChange(win, r.el, song(), { changed: () => {} });
  r.input.value = ' a ';
  void r.submit();
  await settle();
  expect(posts).toEqual([]);
  expect(r.error.textContent).toBe('Say what to change, in a few words.');
  r.input.value = '  more drums  ';
  void r.submit();
  await settle();
  expect(posts).toEqual([{ url: '/api/try/abc123def456/change', body: { change: 'more drums' } }]);
  expect(r.box.innerHTML).toContain('Changed: more drums');
});

test('one request at a time: taps while the change is made send nothing more', async () => {
  const { wireChange } = await import('./tryBox');
  const r = row();
  const { win, posts } = page([{ status: 200, body: { song: { ...song(), code: 'x' }, change: { left: false, chip: 'faster', text: 'Make it faster' } } }]);
  wireChange(win, r.el, song(), { changed: () => {} });
  const first = r.chips[0].on.at(-1)!;
  void first({ preventDefault() {} });
  void first({ preventDefault() {} });
  void r.chips[2].on.at(-1)!({ preventDefault() {} });
  await settle();
  expect(posts).toHaveLength(1);
});

test('a change that could not be made: the row comes back with one plain line; when it cannot be asked again, the row says so', async () => {
  const { wireChange } = await import('./tryBox');
  const r = row();
  const { win, posts } = page([{ status: 200, body: { fallback: true, left: true } }, { status: 200, body: { fallback: true, left: false } }]);
  const got: unknown[] = [];
  wireChange(win, r.el, song(), { changed: (n) => got.push(n) });
  void r.tap(0);
  await settle();
  expect(r.box.dataset.changeState).toBe('open');
  expect(r.box.innerHTML).toContain('That change didn&#39;t work. Try it once more.');
  void r.tap(1);
  await settle();
  expect(posts.map((p) => p.body)).toEqual([{ chip: 'faster' }, { chip: 'bass' }]);
  expect(r.box.dataset.changeState).toBe('gone');
  expect(r.box.innerHTML).toContain('Keep your track to change it by asking.');
  expect(got).toEqual([]);
});

test('a server from before the change (no such route) or a track that is not this phone\'s: no row, no second try', async () => {
  const { wireChange } = await import('./tryBox');
  const r = row();
  const { win, posts } = page([{ status: 404, body: { error: 'That track is gone.' } }]);
  wireChange(win, r.el, song(), { changed: () => {} });
  void r.tap(0);
  await settle();
  expect(posts).toHaveLength(1);
  expect(r.box.dataset.changeState).toBe('gone');
});

test('a row that is not open (used, or none) wires nothing', async () => {
  const { wireChange } = await import('./tryBox');
  const r = row('used');
  wireChange(page([]).win, r.el, song(), { changed: () => {} });
  expect(r.chips.every((c) => c.on.length === 0)).toBe(true);
});

// While the row says "Changing your track", Keep my track cannot be pressed; it comes back with the result.
test('Keep my track waits while the change is made, and is back when it is made or has failed', async () => {
  const { wireChange } = await import('./tryBox');
  for (const answer of [
    { status: 200, body: { song: { ...song(), code: 'setcpm(40)' }, change: { left: false, chip: 'faster', text: 'Make it faster' } } },
    { status: 200, body: { fallback: true, left: true } },
    { status: 500, body: {} },
  ]) {
    const r = row();
    const keep = { disabled: false };
    const el = { querySelector: (s: string) => (s === '[data-try-keep]' ? keep : r.el.querySelector(s)), isConnected: false } as unknown as HTMLElement;
    const { win } = page([answer]);
    wireChange(win, el, song(), { changed: () => {} });
    expect(keep.disabled).toBe(false);
    void r.tap(0);
    await Promise.resolve();
    expect(r.box.dataset.changeState).toBe('busy');
    expect(keep.disabled, 'while the change is made').toBe(true);
    await settle();
    await settle();
    expect(r.box.dataset.changeState).not.toBe('busy');
    expect(keep.disabled, `after ${JSON.stringify(answer.body)}`).toBe(false);
  }
});
