import { expect, test } from 'vitest';
import { installRecorder, recordableUrl } from './recorder';

const ID = '0b1d4c2e-1111-4a2b-9c3d-123456789abc';

/** Just enough of a document: the head's scripts, querySelector for the two lookups recorder.ts makes. */
function fakeDoc(umamiSrc: string | null, doNotTrack: string | null = null, href = 'https://shawarma.example/', integrity = '', fileTool = false) {
  type El = { src: string; defer: boolean; dataset: Record<string, string>; integrity?: string; crossOrigin?: string | null };
  const scripts: El[] = umamiSrc ? [{ src: umamiSrc, defer: true, dataset: { websiteId: ID }, integrity }] : [];
  const location = { href };
  const replaced: string[] = [];
  const history = { state: null, replaceState: (_s: unknown, _t: string, url: string) => { replaced.push(url); location.href = new URL(url, location.href).href; } };
  const doc = {
    defaultView: { navigator: { doNotTrack }, location, history },
    head: { appendChild: (el: El) => { scripts.push(el); return el; } },
    createElement: () => ({ src: '', defer: false, dataset: {} as Record<string, string> }),
    querySelector: (sel: string) => sel === '[data-file-tool]' ? (fileTool ? {} : null) : sel === 'script[data-shawarma-recorder]'
      ? scripts.find((s) => 'shawarmaRecorder' in s.dataset) ?? null
      : scripts.find((s) => s.dataset.websiteId && s.src && !('shawarmaRecorder' in s.dataset)) ?? null,
  };
  return { doc: doc as unknown as Document, scripts, replaced, location };
}

test("adds recorder.js from the Umami tag's host, for the same website, once", () => {
  const { doc, scripts } = fakeDoc('https://analytics.example.com/script.js');
  const s = installRecorder(doc)!;
  expect(s.src).toBe('https://analytics.example.com/recorder.js');
  expect(s.dataset.websiteId).toBe(ID);
  expect(s.defer).toBe(true);
  expect(installRecorder(doc)).toBeNull();
  expect(scripts.filter((x) => 'shawarmaRecorder' in x.dataset)).toHaveLength(1);
});

test('no Umami tag or a plain-http host: nothing loads', () => {
  expect(installRecorder(fakeDoc(null).doc)).toBeNull();
  const http = fakeDoc('http://analytics.example/script.js');
  expect(installRecorder(http.doc)).toBeNull();
  expect(http.scripts).toHaveLength(1);
});

test('Do Not Track on: the recorder does not load', () => {
  const { doc, scripts } = fakeDoc('https://analytics.example.com/script.js', '1');
  expect(installRecorder(doc)).toBeNull();
  expect(scripts).toHaveLength(1);
});

test("recorder.js gets the Umami tag's version query, so a cache serves the recorder of the same Umami", () => {
  const { doc } = fakeDoc('https://analytics.example.com/script.js?v=3.5.0');
  expect(installRecorder(doc)!.src).toBe('https://analytics.example.com/recorder.js?v=3.5.0');
});

// rrweb stores the page address in every replay; a query string can hold a reported problem, a return path or an ad
// click id. Pure where-from-tags are dropped from the address first; other query strings are not recorded.
test('a page address with where-from tags only: the tags are dropped from the address before the recorder loads', () => {
  const { doc, scripts, replaced, location } = fakeDoc('https://analytics.example.com/script.js', null, 'https://shawarma.example/ar/?from=tiktok&ttclid=E.C.P.abc&utm_source=x#how');
  expect(installRecorder(doc)).not.toBeNull();
  expect(replaced).toEqual(['/ar/#how']);
  expect(location.href).toBe('https://shawarma.example/ar/#how');
  expect(scripts).toHaveLength(2);
});

test('any other query string: the recorder does not load and the address is left as it is', () => {
  for (const href of ['https://shawarma.example/contact?from=app&problem=Error%20at%20%2Fapp', 'https://shawarma.example/contact?from=app',
    'https://shawarma.example/?inapp=1&from=tiktok', 'https://shawarma.example/#access_token=x']) {
    const { doc, scripts, replaced } = fakeDoc('https://analytics.example.com/script.js', null, href);
    expect(installRecorder(doc), href).toBeNull();
    expect(replaced).toEqual([]);
    expect(scripts).toHaveLength(1);
  }
});

test('recordableUrl: the address to record, or null', () => {
  expect(recordableUrl('https://shawarma.example/made')).toBe('https://shawarma.example/made');
  expect(recordableUrl('https://shawarma.example/made?')).toBe('https://shawarma.example/made');
  expect(recordableUrl('https://shawarma.example/?FROM=go&fbclid=1&gclid=2')).toBe('https://shawarma.example/');
  expect(recordableUrl('https://shawarma.example/?example=1')).toBeNull();
  expect(recordableUrl('https://shawarma.example/?from=app')).toBeNull();
});

test('a page with a file tool is never recorded: a dropped file\'s name would be in the replay', () => {
  const { doc, scripts } = fakeDoc('https://analytics.example.com/script.js', null, 'https://shawarma.example/tools/loudness', '', true);
  expect(installRecorder(doc)).toBeNull();
  expect(scripts).toHaveLength(1);
});
