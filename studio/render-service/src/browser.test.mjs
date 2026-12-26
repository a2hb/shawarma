// The render browser's walls, in a real headless Chromium (skipped when none is installed): song code runs in the
// sandboxed 127.0.0.1 runtime frame and must not reach the __renderChunk binding, open a WebSocket to another
// server, or start WebRTC.
import http from 'node:http';
import { chromium } from 'playwright-core';
import { afterEach, expect, test } from 'vitest';
import { browserRenderer, sharedLaunch } from './browser.mjs';

const hasChromium = await chromium.launch({ headless: true }).then((b) => b.close().then(() => true), () => false);

const servers = [];
afterEach(async () => { await Promise.all(servers.splice(0).map((s) => new Promise((r) => { s.closeAllConnections?.(); s.close(r); }))); });
const listen = async (s) => { servers.push(s); await new Promise((r) => s.listen(0, '127.0.0.1', r)); return s.address().port; };

// The page (localhost) puts the "song" in a sandboxed runtime frame (127.0.0.1), as the app does, waits for the
// frame's report, then sends one real piece itself.
const PAGE = `<!doctype html><script>
window.__shawarmaRender = (req) => new Promise((ok) => {
  addEventListener('message', async (e) => {
    await window.__renderChunk(btoa('real'));
    ok({ sampleRate: 48000, frames: 1, seconds: 0, cps: 0.5, truncated: false, missing: [], report: e.data });
  });
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-scripts');
  f.src = 'http://127.0.0.1:' + location.port + '/runtime?ws=' + req.wsPort;
  document.body.appendChild(f);
});
window.__shawarmaReady = true;
</script><body></body>`;
const RUNTIME = `<!doctype html><script>
(async () => {
  const report = {};
  try { await window.__renderChunk(btoa('evil')); report.binding = 'called'; } catch (e) { report.binding = 'refused'; }
  report.bindingType = typeof window.__renderChunk;
  report.rtc = typeof RTCPeerConnection + '/' + typeof webkitRTCPeerConnection;
  report.ws = await new Promise((ok) => {
    try {
      const ws = new WebSocket('ws://127.0.0.1:' + new URLSearchParams(location.search).get('ws') + '/x');
      ws.onopen = () => ok('open'); ws.onerror = () => ok('error'); ws.onclose = () => ok('closed');
      setTimeout(() => ok('timeout'), 3000);
    } catch (e) { ok('threw'); }
  });
  parent.postMessage(report, '*');
})();
</script>`;

test.skipIf(!hasChromium)('song code in the runtime frame cannot feed __renderChunk, open a WebSocket, or use WebRTC', async () => {
  const port = await listen(http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.url.startsWith('/render.html') ? PAGE : RUNTIME);
  }));
  let upgrades = 0;
  const ws = http.createServer();
  ws.on('upgrade', (_req, socket) => { upgrades++; socket.destroy(); });
  const wsPort = await listen(ws);
  const pieces = [];
  const render = browserRenderer({ origin: `http://127.0.0.1:${port}` });
  const r = await render({ code: 'x', cycles: 1, maxSeconds: 1, wsPort }, { onPcm: async (b) => { pieces.push(b.toString()); }, signal: new AbortController().signal });
  // only the page's own piece arrived; the frame's call was refused
  expect(pieces).toEqual(['real']);
  expect(r.report.binding).not.toBe('called');
  // no WebSocket reached the other server, and there is no WebRTC
  expect(upgrades).toBe(0);
  expect(r.report.ws).not.toBe('open');
  expect(r.report.rtc).toBe('undefined/undefined');
}, 60_000);

test('the shared browser (tests and a developer\'s Mac): one start for many renders, a fresh context each, a new start after a crash', async () => {
  let starts = 0, up = true;
  const contexts = [];
  const launch = sharedLaunch(async (o) => {
    starts++; up = true;
    expect(o.args).toContain('--disable-audio-output');
    return { isConnected: () => up, newContext: async () => { const c = { closed: false, close: async () => { c.closed = true; } }; contexts.push(c); return c; } };
  });
  for (let i = 0; i < 3; i++) { const b = await launch({ args: [] }); await b.newContext(); await b.close(); }
  expect(starts).toBe(1);
  expect(contexts).toHaveLength(3);
  expect(contexts.every((c) => c.closed)).toBe(true);
  up = false;
  await launch({ args: [] });
  expect(starts).toBe(2);
});
