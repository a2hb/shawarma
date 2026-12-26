// Renders one song in a fresh headless Chromium (launched per render and closed after it, so a song that hangs or
// leaks never outlives its render, and an idle worker holds no browser). The page is the app's own offline export
// (studio/app/src/render/headless.ts); samples arrive through the __renderChunk binding, in order. The browser may
// only load from the local file server: every other request (another container, the internet) is refused, whatever
// the song's code asks for. That covers HTTP (route), WebSockets (routeWebSocket) and WebRTC (no RTCPeerConnection
// or WebTransport in any frame, and no UDP outside a proxy). Only the page itself (the main frame) may call
// __renderChunk: the song's code runs in the runtime frame and is refused.
import { chromium } from 'playwright-core';

const LAUNCH_ARGS = [
  '--mute-audio',
  '--autoplay-policy=no-user-gesture-required',
  // the runtime frame (127.0.0.1) runs in its own process, apart from the page (localhost), as in the app
  '--site-per-process',
  // the container runs as an unprivileged user without user namespaces: no Chromium sandbox there (see
  // docs/RUNNING.md, render worker); the container itself is the boundary (read-only, no capabilities, no internet)
  '--no-sandbox',
  '--disable-gpu',
  // WebRTC: no UDP outside a proxy (there is none), on top of the missing RTCPeerConnection below
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
];

/** Most bytes one __renderChunk call may carry: the page sends 2 MB pieces (app src/render/headless.ts). */
export const MAX_CHUNK_BYTES = 4 << 20;

/** Runs in every frame before its own scripts: no WebRTC or WebTransport for the song's code. */
const NO_PEER_NETWORK = () => {
  for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport']) {
    try { Object.defineProperty(globalThis, k, { value: undefined, writable: false, configurable: false }); } catch { /* already gone */ }
  }
};

/** The __renderChunk binding: the page's main frame only, base64 strings of at most MAX_CHUNK_BYTES. */
export function chunkBinding(page, onPcm) {
  return async (source, b64) => {
    if (source?.frame !== page.mainFrame()) throw new Error('not allowed');
    if (typeof b64 !== 'string' || b64.length > Math.ceil(MAX_CHUNK_BYTES / 3) * 4) throw new Error('bad piece');
    await onPcm(Buffer.from(b64, 'base64'));
  };
}

/** Whether the browser may load `url`: only the local file server (both loopback names) and in-page data. */
export function allowedUrl(url, port) {
  if (url.startsWith('data:') || url.startsWith('blob:')) return true;
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port === String(port);
}

/**
 * For a developer's Mac and the tests only (RENDER_SHARED_BROWSER=1, never in the container): one browser for all
 * renders, a fresh context each. Every start of a browser that opens sound leaks about 38 ports in macOS's audio
 * service until the Mac restarts; one shared browser leaks none (20 renders each).
 */
export function sharedLaunch(launch = (o) => chromium.launch(o)) {
  let browser = null;
  return async (o) => {
    if (!browser || !(await browser.then((b) => b.isConnected(), () => false))) browser = launch({ ...o, args: [...o.args, '--disable-audio-output'] });
    const b = await browser;
    let context = null, closed = false;
    return {
      newContext: async () => { context = await b.newContext(); if (closed) await context.close(); return context; },
      close: async () => { closed = true; await context?.close(); },
    };
  };
}

/**
 * A renderer for the file server at `origin` (http://127.0.0.1:<port>): render(req, { onPcm, signal }) resolves
 * to the page's summary plus renderMs (the render itself, after the page and its sounds loaded). Aborting the
 * signal closes the browser at once.
 */
export function browserRenderer({ origin, allowSamples = () => () => {}, launch = (o) => chromium.launch(o) }) {
  const port = new URL(origin).port;
  return async function render(req, { onPcm, signal }) {
    if (signal.aborted) throw new Error('aborted');
    // the owner's samples, through the local file server, for this render only
    const endSamples = req.samples ? allowSamples(req.samples) : () => {};
    const browser = await launch({ headless: true, args: LAUNCH_ARGS }).catch((e) => { endSamples(); throw e; });
    const close = () => { browser.close().catch(() => {}); };
    signal.addEventListener('abort', close);
    try {
      const context = await browser.newContext();
      await context.route('**/*', (route) => (allowedUrl(route.request().url(), port) ? route.continue() : route.abort('blockedbyclient')));
      // the render page uses no WebSocket: every one is closed before it reaches the network
      await context.routeWebSocket(() => true, (ws) => { ws.close(); });
      await context.addInitScript(NO_PEER_NETWORK);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.exposeBinding('__renderChunk', chunkBinding(page, onPcm));
      const packs = `http://127.0.0.1:${port}/packs`;
      // the page on localhost, so the runtime frame (127.0.0.1) is another site in another process
      await page.goto(`http://localhost:${port}/render.html?packs=${encodeURIComponent(packs)}`, { timeout: 60_000 });
      await page.waitForFunction(() => window.__shawarmaReady === true, null, { timeout: 60_000 });
      const t0 = Date.now();
      try {
        const { samples, ...song } = req;
        const r = await page.evaluate((x) => window.__shawarmaRender(x), { ...song, ...(samples ? { samplesUrl: `http://127.0.0.1:${port}${samples.base}/strudel.json` } : {}) });
        return { ...r, renderMs: Date.now() - t0 };
      } catch (e) {
        if (signal.aborted) throw new Error('aborted');
        const msg = String(e?.message ?? e).replace(/^page\.evaluate: (Error: )?/, '').split('\n')[0];
        // the song's own error (it threw, a sound failed): another try would end the same way
        throw Object.assign(new Error(errors.length && !msg ? errors[0] : msg), { code: 'song_error' });
      }
    } finally {
      endSamples();
      signal.removeEventListener('abort', close);
      await browser.close().catch(() => {});
    }
  };
}
