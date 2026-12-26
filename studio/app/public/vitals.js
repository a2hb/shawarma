// What Umami gets from this page, decided before its tracker runs: the tracker is deferred and runs after the
// parser finishes (readyState "interactive"), so changes to its tag made then are what it reads. This file is
// deferred too (never parser-blocking) and comes before the tracker's tag, so it runs first.
//   - Our own checks (a user agent with ShawarmaMonitor, studio/shared/src/monitor.ts; the same list here, a
//     test keeps the two equal) send Umami nothing: Umami's own switch (localStorage umami.disabled) and a tag
//     without its website id, for a browser without storage. They load /?from=tiktok with TikTok's user agent
//     and would otherwise count as TikTok visitors.
//   - Automated visitors send Umami nothing: their tag loses the website id and window.__shawarmaBot tells tryBox.ts
//     not to count its steps. By user agent (the same list as monitor.ts), navigator.webdriver, or a screen no person
//     has: no touch at 800x600, 1024x1024 or 1600x1200 (the sizes of browser farms), or a phone that reports 800 or
//     more wide (a real phone held sideways is 500 high at most). And a laptop with a random, nearly square screen, no
//     touch (1213x1119, 1044x1203, a new size each time). Real monitors near that shape stay people: 5:4 (1280x1024), a square one, 9:8 (1280x1440). This last
//     one is a guess by shape, so it says 'screen' and a hand on such a page is still counted on its own (try-odd,
//     tryBox.ts countPerson): if that number grows, the rule is wrong. Never an old Chrome version: those are people.
//     The page itself behaves the same, and Umami's switch stays off: it would outlast a wrong guess.
//   - Web Vitals only for pages that open on screen. TikTok's in-app browser loads the page hidden before the
//     tap (a preload), and its load time then runs until someone opens it, or forever. Such a page drops data-performance from Umami's tag. Page counts and events are not touched.
(function () {
  var ua = navigator.userAgent || '';
  var monitor = /\bShawarmaMonitor\b|\bshawarma-agent-check\b/i.test(ua);
  var w = screen.width, h = screen.height;
  var ratio = h / w;
  var oddScreen = !monitor && !navigator.maxTouchPoints && w >= 1000 && w <= 1450 && ratio > 0.85 && ratio < 1.25
    && w !== h && Math.abs(ratio - 1.125) > 0.003;
  var known = !monitor && (/thirdLandingPageFeInfra|HeadlessChrome/.test(ua) || navigator.webdriver === true
    || (!navigator.maxTouchPoints && /^(800x600|1024x1024|1600x1200)$/.test(w + 'x' + h))
    || (/iPhone|Android.*Mobile/.test(ua) && w >= 800 && h >= 500));
  var automated = known || oddScreen;
  var admin = /^(\/ar)?\/admin(\/|$)/.test(location.pathname);
  var noId = monitor || automated || admin;
  if (automated) window.__shawarmaBot = known ? true : 'screen';
  if (monitor) {
    try { localStorage.setItem('umami.disabled', '1'); } catch (e) { /* no storage: the tag below still goes */ }
  }
  if (!noId && document.visibilityState !== 'hidden') return;
  function drop() {
    if (document.readyState === 'loading') return;
    document.removeEventListener('readystatechange', drop);
    var tag = document.querySelector('script[data-website-id]');
    if (!tag) return;
    if (noId) tag.removeAttribute('data-website-id');
    else tag.removeAttribute('data-performance');
  }
  // loaded with defer (the pages' <head>): it runs once the parser is done, before the deferred tracker after it, so it
  // acts at once; a page that runs it while still parsing waits for that
  if (document.readyState === 'loading') document.addEventListener('readystatechange', drop);
  else drop();
})();
