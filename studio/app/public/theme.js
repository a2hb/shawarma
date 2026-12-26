// Sets <html data-theme="light|dark"> before the page draws: the person's choice (Settings: Light, Dark,
// System) or else the system's, following it live. tokens.css holds the values; nothing else knows the theme.
(function () {
  var KEY = 'shawarma.theme';
  var choice = null;
  try { choice = localStorage.getItem(KEY); } catch (e) { /* private mode */ }
  var dark = window.matchMedia('(prefers-color-scheme: dark)');
  var root = document.documentElement;
  function picked() { return choice === 'light' || choice === 'dark' ? choice : null; }
  function apply() {
    root.dataset.theme = picked() || (dark.matches ? 'dark' : 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    var bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    if (meta && bg) meta.setAttribute('content', bg);
    var isDark = root.dataset.theme === 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach(function (b) { b.setAttribute('aria-pressed', String(isDark)); });
    window.dispatchEvent(new Event('shawarma:theme'));
  }
  // the navbar switch on the public pages (DocPage ThemeToggle): flips light and dark, and remembers it
  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-theme-toggle]') : null;
    if (!b) return;
    choice = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, choice); } catch (err) { /* private mode */ }
    apply();
  });
  apply();
  dark.addEventListener('change', function () { if (!picked()) apply(); });
  document.addEventListener('DOMContentLoaded', apply);
  window.shawarmaTheme = {
    get: function () { return picked() || 'system'; },
    set: function (value) {
      choice = value === 'light' || value === 'dark' ? value : null;
      try { if (choice) localStorage.setItem(KEY, choice); else localStorage.removeItem(KEY); } catch (e) { /* private mode */ }
      apply();
    },
  };
})();

// An old copy of a page (TikTok keeps the page it loaded before the tap, and shows it later) asks for /assets/
// files that a newer deploy removed: then no script on it runs, not even seo/staleBuild.ts. This file is outside
// the bundle and every page, old copies too, loads it fresh; so here a script or stylesheet from /assets/ that
// fails before the page has finished loading reloads it, once for each address. Later failures (a lazy part on a
// bad network) never reload: that could lose work in the editor.
// Nor does a page that is going elsewhere: WebKit stops its unfinished files when a link is followed, and a reload
// then cancelled the tap (an iPhone's "Sign in" tapped before the page script had loaded: nothing opened). iPhones
// send no beforeunload, so a followed link (a click nothing prevented) counts too.
(function () {
  var KEY = 'shawarma.reloadedForAsset';
  var leaving = false;
  function leave() { leaving = true; }
  window.addEventListener('beforeunload', leave);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', function () { leaving = false; }); // back from the back-forward cache
  window.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || e.defaultPrevented || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    if (a.hash && a.href.split('#')[0] === location.href.split('#')[0]) return; // a link within this page
    leave();
  });
  window.addEventListener('error', function (e) {
    if (leaving || document.readyState === 'complete') return;
    var el = e.target;
    var url = el && el.tagName === 'SCRIPT' ? el.src : el && el.tagName === 'LINK' ? el.href : '';
    if (!url || url.indexOf(location.origin + '/assets/') !== 0) return;
    // once for each address, and never twice in a minute: with two files that both keep failing (an ad blocker, a
    // firewall) the page used to take turns between them and load again without end
    try {
      var seen = (sessionStorage.getItem(KEY) || '').split(' ');
      if (seen.indexOf(url) >= 0 || Date.now() - Number(sessionStorage.getItem(KEY + 'At') || 0) < 60000) return;
      sessionStorage.setItem(KEY, seen.concat(url).slice(-20).join(' '));
      sessionStorage.setItem(KEY + 'At', String(Date.now()));
    } catch (err) { return; } // no storage: can't guard against a loop, so don't reload
    location.reload();
  }, true);
})();

// The home page's song box is a plain form until its script is ready (landing/tryBox.ts: after the page script has
// loaded and GET /api/try has answered, seconds on a slow phone). Sent before that, the form reloaded the page and
// lost what was typed; it never has to go anywhere, so it is never sent: an early tap is noted on the form
// (data-try-asked) and tryBox.ts makes the song once it is ready.
document.addEventListener('submit', function (e) {
  var form = e.target;
  if (!form || !form.matches || !form.matches('form[data-try]')) return;
  e.preventDefault();
  if (form.hasAttribute('data-try-ready')) return;
  // a one-tap request (a chip in the box, SongBox.tsx): its words go into the box now, the track is made once ready
  var chip = e.submitter && e.submitter.getAttribute && e.submitter.getAttribute('data-try-chip');
  var box = form.querySelector('textarea');
  if (chip && box) {
    // "Surprise me" (data-try-asks): one of its requests, as landing/homeScrollLogic.ts chipWords picks
    var asks = null;
    try { asks = JSON.parse(e.submitter.getAttribute('data-try-asks') || 'null'); } catch (err) { asks = null; }
    box.value = asks && asks.length ? asks[Math.floor(Math.random() * asks.length)] : e.submitter.textContent;
    form.setAttribute('data-try-from-chip', chip);
  }
  form.setAttribute('data-try-asked', '');
}, true);

// A style chip of the box (SongBox.tsx `styles`) tapped before the page script is there: its request goes into the box at
// once, so the tap is not lost. Its five seconds play on a tap once the script has loaded (landing/readyTracks.ts sets
// __shawarmaReady and takes over).
document.addEventListener('click', function (e) {
  if (window.__shawarmaReady) return;
  var chip = e.target && e.target.closest && e.target.closest('button[data-style-ask]');
  var form = chip && chip.closest('form[data-try]');
  var box = form && form.querySelector('textarea');
  if (!box) return;
  // the same chip again, its words as written: that tap makes the track (held until the script is ready, above)
  if (box.getAttribute('data-try-style') === chip.getAttribute('data-style') && box.value === box.getAttribute('data-try-style-ask') && box.value) {
    if (form.requestSubmit) form.requestSubmit(); else form.querySelector('.ld-make').click();
    return;
  }
  box.value = chip.getAttribute('data-style-ask');
  box.setAttribute('data-try-style', chip.getAttribute('data-style'));
  box.setAttribute('data-try-style-ask', box.value);
});

// The home page's orb (or "Hear a track", which plays it whole) tapped before its script is there (landing/orbPlay.ts): it plays as soon as it can.
document.addEventListener('click', function (e) {
  var hear = e.target && e.target.closest && e.target.closest('[data-hear-now]');
  var orb = hear ? document.querySelector('[data-orb]') : e.target && e.target.closest && e.target.closest('[data-orb]');
  if (orb && !document.querySelector('.ld-home[data-live]')) orb.setAttribute('data-asked', hear ? 'hear' : '');
});

// A scene of the game table (/table) tapped before the page script is there: the card lights up at once, and the scene
// plays when the room is live (table/mountPublic.tsx reads data-early). A second tap elsewhere takes over.
document.addEventListener('click', function (e) {
  var card = e.target && e.target.closest && e.target.closest('[data-table-room]:not([data-live]) [data-scene]');
  if (!card) return;
  var room = card.closest('[data-table-room]');
  room.querySelectorAll('.coming').forEach(function (x) { x.classList.remove('coming'); });
  card.classList.add('coming');
  room.setAttribute('data-early', card.getAttribute('data-scene'));
});
