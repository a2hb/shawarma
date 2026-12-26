// Shawarma's service worker. Its ONLY jobs: show a push message about the person's track, and open the track when
// the message is tapped (server/src/push/service.ts sends them).
//
// It must NEVER cache anything and has NO fetch handler, on purpose: pages, builds and the API always come from the
// server. The app has its own new-build reload (src/seo/staleBuild.ts) and the server switches builds blue/green; a
// caching worker would pin people to an old build. src/push/worker.test.ts fails if a fetch handler appears here.
//
// It is registered only after the person said yes to messages (src/push/pushClient.ts), at /sw.js with scope "/".
// The kill switch (SHAWARMA_PUSH_WORKER=off) makes the server send a worker that unregisters itself instead
// (server/src/http/pushWorker.ts), and the app unregisters it too when messages are off.
'use strict';

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

/** Only a path on this site ("/open?song=…"), never another address. */
function safePath(u) {
  // the browser's own URL parser decides (it drops tabs and newlines, and reads "\\" as "/"): only this site, and a path
  // that starts with exactly one "/"; what is opened is the parsed path, never the raw text
  if (typeof u !== 'string' || u.length > 300 || u.charAt(0) !== '/') return '/';
  try {
    var parsed = new URL(u, self.location.origin);
    if (parsed.origin !== self.location.origin) return '/';
    var path = parsed.pathname + parsed.search + parsed.hash;
    return path.charAt(0) === '/' && path.charAt(1) !== '/' && path.charAt(1) !== '\\' ? path : '/';
  } catch (err) { return '/'; }
}
function text(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }
/** Keeps the worker alive until `p` settles (an event the browser did not send itself can't be held: it runs anyway). */
function hold(e, p) { try { e.waitUntil(p); } catch (err) { /* not the browser's own event */ } }

self.addEventListener('push', function (e) {
  var m = {};
  try { m = e.data ? e.data.json() : {}; } catch (err) { m = {}; }
  var ar = m.lang === 'ar';
  var title = text(m.title, 80) || (ar ? 'شاورما' : 'Shawarma');
  hold(e, self.registration.showNotification(title, {
    body: text(m.body, 200),
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: text(m.tag, 20) || undefined,
    lang: ar ? 'ar' : 'en',
    dir: ar ? 'rtl' : 'ltr',
    data: { url: safePath(m.url), id: typeof m.id === 'number' ? m.id : null },
  }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var data = e.notification.data || {};
  var path = safePath(data.url);
  var target = new URL(path, self.location.origin).href;
  hold(e, (async function () {
    // the tap is the one thing counted about a message (the admin's Push block); nothing else is sent
    if (typeof data.id === 'number') {
      fetch('/api/push/opened', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: data.id }) }).catch(function () {});
    }
    var open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (var i = 0; i < open.length; i += 1) {
      var c = open[i];
      // a page of this site, not a frame inside one (the track's sound runs in a frame of its own)
      if (new URL(c.url).origin !== self.location.origin || c.frameType === 'nested') continue;
      try { await c.focus(); } catch (err) { /* not allowed: the page still opens the track */ }
      // the open page opens the track itself (src/push/pushClient.ts listens)
      c.postMessage({ type: 'shawarma-open', url: path });
      return;
    }
    await self.clients.openWindow(target);
  })());
});
