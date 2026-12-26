// The browser's error reports (errorReports.ts): uncaught errors and rejections are sent once each, with
// the path only and emails redacted; other origins' "Script error.", extensions' errors and more than 5 a
// page are not.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installErrorReports, reportBrowserError, resetErrorReports } from './errorReports';

let sent: Record<string, unknown>[];
let win: EventTarget;
beforeEach(() => {
  sent = [];
  win = new EventTarget();
  vi.stubGlobal('location', { pathname: '/make/horror-music' });
  installErrorReports(win as Window, (body) => sent.push(JSON.parse(body)));
});
afterEach(() => { resetErrorReports(); vi.unstubAllGlobals(); });

const fire = (type: string, props: Record<string, unknown>) => win.dispatchEvent(Object.assign(new Event(type), props));

test('an uncaught error is sent once, with its type, path and stack, emails replaced', () => {
  const e = new TypeError('no song for me@example.com');
  fire('error', { error: e, message: e.message });
  fire('error', { error: e, message: e.message });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ type: 'TypeError', message: 'no song for [email]', path: '/make/horror-music' });
  expect(String(sent[0].stack)).not.toContain('example.com');
});

test('a rejected promise is sent; a rejection with a plain value too', () => {
  fire('unhandledrejection', { reason: new Error('audio context closed') });
  fire('unhandledrejection', { reason: 'just a string' });
  expect(sent.map((s) => s.message)).toEqual(['audio context closed', 'just a string']);
});

test('"Script error." and errors from browser extensions are not sent', () => {
  fire('error', { error: null, message: 'Script error.' });
  const ext = new Error('extension broke');
  ext.stack = 'Error: extension broke\n    at chrome-extension://abc/content.js:1:1';
  fire('error', { error: ext, message: ext.message });
  expect(sent).toEqual([]);
});

test('at most 5 different errors from one page load', () => {
  for (let i = 0; i < 8; i++) reportBrowserError(new Error(`failure ${i}`));
  expect(sent).toHaveLength(5);
});
