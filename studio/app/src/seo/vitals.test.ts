// public/vitals.js: a page that starts hidden (TikTok's preload) sends no Web Vitals to Umami. Its load time runs
// until someone opens it (one iPhone preload read 23.9 s), so it would only make the load-time numbers lie.
// Our own checks (ShawarmaMonitor in the user agent) send Umami nothing at all.
import fs from 'node:fs';
import vm from 'node:vm';
import { expect, test } from 'vitest';

const source = fs.readFileSync(new URL('../../public/vitals.js', import.meta.url), 'utf8');
const VISITOR = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0';

/** Runs vitals.js with the page in `visibility`, then the parser finishing (readyState interactive). */
function run(visibility: 'visible' | 'hidden', { tag = true, ua = VISITOR, storage = true, webdriver = false, width = 390, height = 844, touch = 5, path = '/', ready = 'loading' } = {}) {
  const attrs = new Map<string, string>(tag ? [['data-performance', 'true'], ['data-website-id', 'w']] : []);
  const stored = new Map<string, string>();
  const on: Record<string, (() => void)[]> = {};
  const document = {
    visibilityState: visibility,
    readyState: ready,
    addEventListener: (type: string, fn: () => void) => { (on[type] ??= []).push(fn); },
    removeEventListener: (type: string, fn: () => void) => { on[type] = (on[type] ?? []).filter((f) => f !== fn); },
    querySelector: (sel: string) => (tag && sel === 'script[data-website-id]' && attrs.has('data-website-id')
      ? { removeAttribute: (k: string) => { attrs.delete(k); } } : null),
  };
  const localStorage = { setItem: (k: string, v: string) => { if (!storage) throw new Error('no storage'); stored.set(k, v); } };
  const window: { __shawarmaBot?: boolean | 'screen' } = {};
  vm.runInNewContext(source, {
    window, document, localStorage,
    navigator: { userAgent: ua, webdriver, maxTouchPoints: touch },
    screen: { width, height },
    location: { pathname: path },
  });
  // the parser finishes (a page still loading); a deferred run starts after that, so no change comes before Umami's
  if (ready === 'loading') { document.readyState = 'interactive'; for (const fn of on.readystatechange ?? []) fn(); }
  return { attrs, stored, bot: Boolean(window.__shawarmaBot), flag: window.__shawarmaBot };
}

test('a page that starts hidden: the Umami tag loses data-performance before the tracker runs', () => {
  const { attrs, stored } = run('hidden');
  expect(attrs.has('data-performance')).toBe(false);
  expect(attrs.has('data-website-id')).toBe(true);
  expect(stored.size).toBe(0);
});

test('a page that starts visible keeps Web Vitals', () => {
  expect(run('visible').attrs.has('data-performance')).toBe(true);
});

test('no Umami tag (analytics off): nothing breaks', () => {
  expect(() => run('hidden', { tag: false })).not.toThrow();
  expect(() => run('visible', { tag: false, ua: `${VISITOR} ShawarmaMonitor/1` })).not.toThrow();
  expect(() => run('visible', { tag: false, webdriver: true })).not.toThrow();
});

test('our own checks: Umami is switched off (its localStorage switch) and its tag loses the website id', () => {
  for (const ua of [`${VISITOR} ShawarmaMonitor/1 (uptime-check)`, 'Mozilla/5.0 (Linux; Android 14) Chrome/155.0 shawarma-agent-check']) {
    const { attrs, stored } = run('visible', { ua });
    expect(stored.get('umami.disabled')).toBe('1');
    expect(attrs.has('data-website-id')).toBe(false);
  }
  // no storage (private mode): the tag alone keeps it out
  const { attrs } = run('visible', { ua: `${VISITOR} ShawarmaMonitor/1`, storage: false });
  expect(attrs.has('data-website-id')).toBe(false);
});

const LAPTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-A156M) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
/** A page Umami never hears of: no website id and the flag for the try counts; never Umami's own switch, and the rest of the page as ever. */
const expectBot = (r: ReturnType<typeof run>) => {
  expect(r.attrs.has('data-website-id')).toBe(false);
  expect(r.bot).toBe(true);
  expect(r.stored.size).toBe(0);
};
const expectPerson = (r: ReturnType<typeof run>) => {
  expect(r.attrs.has('data-website-id')).toBe(true);
  expect(r.bot).toBe(false);
};

test('automated by user agent or by navigator.webdriver', () => {
  expectBot(run('visible', { ua: `${ANDROID} thirdLandingPageFeInfra` }));
  expectBot(run('visible', { ua: 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0.0.0 Safari/537.36', width: 1280, height: 720, touch: 0 }));
  expectBot(run('visible', { ua: LAPTOP, webdriver: true, width: 1440, height: 900, touch: 0 }));
  expectBot(run('hidden', { ua: `${ANDROID} thirdLandingPageFeInfra` }));
});

test('automated by screen: the sizes farms use on devices with no touch', () => {
  for (const [width, height] of [[800, 600], [1024, 1024], [1600, 1200]]) expectBot(run('visible', { ua: LAPTOP, width, height, touch: 0 }));
  // the same sizes with touch, and common laptop sizes, are people
  expectPerson(run('visible', { ua: LAPTOP, width: 800, height: 600, touch: 5 }));
  expectPerson(run('visible', { ua: LAPTOP, width: 1440, height: 900, touch: 0 }));
  expectPerson(run('visible', { ua: LAPTOP, width: 1920, height: 1080, touch: 0 }));
});

// "Laptops" whose screen is a random, nearly square size, a new one each time, are browser farms.
test('automated by screen: a laptop with a random, nearly square screen; the square-ish screens people have are people', () => {
  for (const [width, height] of [[1213, 1119], [1044, 1203], [1437, 1268], [1001, 911], [1390, 1391]]) {
    const r = run('visible', { ua: LAPTOP, width, height, touch: 0 });
    expectBot(r); expect(r.bot).toBe(true);
    expect(r.flag).toBe('screen');
  }
  // 5:4 and 4:3 monitors, 3:2 laptops, a 16:18 monitor at its scaled sizes, a square one, a monitor turned upright
  for (const [width, height] of [[1280, 1024], [1152, 864], [1400, 1050], [1280, 960], [1368, 912], [1440, 960], [1280, 1440], [1440, 1620], [1200, 1200], [1080, 1920], [1200, 1600]]) {
    expectPerson(run('visible', { ua: LAPTOP, width, height, touch: 0 }));
  }
  // the same shape with touch (a folding phone or a tablet) is a person
  expectPerson(run('visible', { ua: LAPTOP, width: 1213, height: 1119, touch: 5 }));
  expect(run('visible', { ua: LAPTOP, webdriver: true, width: 1440, height: 900, touch: 0 }).flag).toBe(true);
});

test('automated by screen: a phone that reports 800 or more wide', () => {
  expectBot(run('visible', { ua: VISITOR, width: 1920, height: 1080 }));
  expectBot(run('visible', { ua: VISITOR, width: 800, height: 600 }));
  expectBot(run('visible', { ua: ANDROID, width: 1600, height: 1200 }));
  expectPerson(run('visible', { ua: VISITOR, width: 390, height: 844 }));
  expectPerson(run('visible', { ua: ANDROID, width: 412, height: 915 }));
  // a real phone held sideways, and a real tablet (no phone in its user agent)
  expectPerson(run('visible', { ua: ANDROID, width: 915, height: 412 }));
  expectPerson(run('visible', { ua: 'Mozilla/5.0 (Linux; Android 14; SM-X110) AppleWebKit/537.36 Chrome/129.0.0.0 Safari/537.36', width: 800, height: 1280 }));
});

test('an old Chrome on an Android phone is a person: never filtered by version', () => {
  expectPerson(run('visible', { ua: 'Mozilla/5.0 (Linux; Android 8.0.0; SM-G950F) AppleWebKit/537.36 Chrome/88.0.4324.93 Mobile Safari/537.36', width: 360, height: 740 }));
});

test('admin pages: the tag loses its website id, with no switch and no bot flag', () => {
  for (const path of ['/admin', '/admin/users/x', '/ar/admin']) {
    const r = run('visible', { ua: LAPTOP, width: 1440, height: 900, touch: 0, path });
    expect(r.attrs.has('data-website-id')).toBe(false);
    expect(r.stored.size).toBe(0);
    expect(r.bot).toBe(false);
  }
  expect(run('visible', { ua: LAPTOP, width: 1440, height: 900, touch: 0, path: '/administrator' }).attrs.has('data-website-id')).toBe(true);
});

// audit F10: the pages load vitals.js with defer (not parser-blocking), so it runs when the parser has finished
// (readyState interactive), before the deferred Umami tag after it: it must act at once then
test('loaded deferred (the parser already done): it still acts before the tracker', () => {
  expect(run('hidden', { ready: 'interactive' }).attrs.has('data-performance')).toBe(false);
  expect(run('visible', { ready: 'interactive', webdriver: true }).attrs.has('data-website-id')).toBe(false);
  expect(run('visible', { ready: 'interactive' }).attrs.has('data-performance')).toBe(true);
});

test('both page templates load vitals.js deferred, before the Umami tag goes in (</head>)', () => {
  for (const file of ['../../index.html', '../../site/index.html']) {
    const html = fs.readFileSync(new URL(file, import.meta.url), 'utf8');
    expect(html, file).toContain('<script defer src="/vitals.js"></script>');
    expect(html.indexOf('/vitals.js'), file).toBeLessThan(html.indexOf('</head>'));
    expect(html, file).toContain('<script src="/theme.js"></script>');   // the theme stays blocking: no flash of the wrong one
  }
});
