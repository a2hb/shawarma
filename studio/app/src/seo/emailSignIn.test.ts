import { MAIL_CONSENT_VERSION } from '@shawarma/shared';
import { expect, test } from 'vitest';
import { cleanEmail, codeComplete, emailProblem, needsNewCode, PENDING_MS, pendingCode, rememberCode, requestCode, resendLabel, sheetHtml, verifyCode } from './emailSignIn';

type Call = { path: string; init: RequestInit };
const fakeFetch = (status: number, body: unknown, calls: Call[] = []) =>
  (async (path: string, init: RequestInit) => {
    calls.push({ path, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;

test('asking for a code posts the address as JSON and reads when to offer a new one', async () => {
  const calls: Call[] = [];
  expect(await requestCode('  a@example.com ', fakeFetch(200, { ok: true, resendAfterSec: 60 }, calls))).toEqual({ ok: true, resendAfterSec: 60 });
  expect(calls[0].path).toBe('/auth/email/start');
  expect(calls[0].init).toMatchObject({ method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' } });
  expect(JSON.parse(String(calls[0].init.body))).toEqual({ email: 'a@example.com' });
});

test("the server's sentence is shown as is; a proxy page or no network gets a plain one", async () => {
  expect(await requestCode('a@example.com', fakeFetch(429, { error: 'Too many sign-in codes for this address in a short time. Wait 50 minutes and try again.', code: 'rate_limited' })))
    .toEqual({ ok: false, error: 'Too many sign-in codes for this address in a short time. Wait 50 minutes and try again.', code: 'rate_limited' });
  expect(await requestCode('a@example.com', fakeFetch(502, '<html>Bad gateway</html>'))).toEqual({ ok: false, error: 'Something went wrong. Try again in a minute.' });
  const offline = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
  expect(await requestCode('a@example.com', offline)).toEqual({ ok: false, error: "Couldn't reach Shawarma. Check your connection and try again." });
});

test('the code goes as digits only, with where to go after; the answer says where', async () => {
  const calls: Call[] = [];
  expect(await verifyCode('a@example.com', '123 456', '/open?demo=a', fakeFetch(200, { ok: true, returnTo: '/open?demo=a' }, calls))).toEqual({ ok: true, returnTo: '/open?demo=a' });
  expect(calls[0].path).toBe('/auth/email/verify');
  expect(JSON.parse(String(calls[0].init.body))).toEqual({ email: 'a@example.com', code: '123456', return: '/open?demo=a' });
  // never off the site, whatever comes back
  expect(await verifyCode('a@example.com', '123456', '/', fakeFetch(200, { ok: true, returnTo: '//evil.example' }))).toEqual({ ok: true, returnTo: '/' });
});

test('wrong and expired codes: the message, and whether a new code is needed now', async () => {
  const wrong = await verifyCode('a@example.com', '000000', '/', fakeFetch(400, { error: 'That code is wrong. 3 tries left.', code: 'wrong_code', triesLeft: 3 }));
  expect(wrong).toEqual({ ok: false, error: 'That code is wrong. 3 tries left.', code: 'wrong_code', triesLeft: 3 });
  expect(needsNewCode(wrong as { code: string; triesLeft: number })).toBe(false);
  expect(needsNewCode({ code: 'wrong_code', triesLeft: 0 })).toBe(true);
  expect(needsNewCode({ code: 'expired' })).toBe(true);
  expect(needsNewCode({ code: 'used_up' })).toBe(true);
  expect(needsNewCode({ code: 'rate_limited' })).toBe(false);
});

test('resend waits 60 seconds; a code counts once it has 6 digits', () => {
  expect(resendLabel(60)).toBe('Send a new code in 60 s');
  expect(resendLabel(1)).toBe('Send a new code in 1 s');
  expect(resendLabel(0)).toBe('Send a new code');
  expect(codeComplete('123456')).toBe(true);
  expect(codeComplete('123 456')).toBe(true);
  expect(codeComplete('12345')).toBe(false);
  expect(codeComplete('12345a')).toBe(false);
});

test('the sheet: labelled fields, the keyboard and autofill a code needs, the terms line', () => {
  const html = sheetHtml({ returnTo: '/', wayOut: '<div class="inapp-way">WAY</div>' });
  expect(html).toContain('<h2 id="signin-title">Sign in with your email</h2>');
  expect(html).toMatch(/<label class="signin-label" for="signin-email">Email<\/label>\s*<input id="signin-email" name="email" type="email" inputmode="email" autocomplete="email"/);
  expect(html).toMatch(/<label class="signin-label" for="signin-code">6-digit code<\/label>\s*<input id="signin-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code"/);
  expect(html).toMatch(/<form class="signin-step" data-step="code" novalidate hidden>/);
  expect(html).toContain('data-resend disabled>Send a new code in 60 s</button>');
  expect(html).toContain('role="alert"');
  expect(html).toContain('By continuing you agree to the <a href="/terms">Terms</a> and the <a href="/privacy">Privacy policy</a>.');
  expect(html).toContain('WAY');
  expect(sheetHtml({ returnTo: '/', terms: '/terms?"><script>' })).not.toContain('<script>');
});

test('an address with a phone keyboard slip is fixed: spaces, a full-width @, a comma for a dot after the @', () => {
  expect(cleanEmail(' sam @ gmail.com ')).toBe('sam@gmail.com');
  expect(cleanEmail('sam＠gmail．com')).toBe('sam@gmail.com');
  expect(cleanEmail('sam.b@gmail,com')).toBe('sam.b@gmail.com');
  expect(emailProblem(cleanEmail('sam @gmail.com'))).toBeNull();
});

test('a wrong address gets a sentence that says what is missing', () => {
  expect(emailProblem('')).toBe('Enter your email address.');
  expect(emailProblem('samgmail.com')).toBe('Your email address needs an @, like you@gmail.com.');
  expect(emailProblem('sam@@gmail.com')).toBe('Your email address can have only one @.');
  expect(emailProblem('@gmail.com')).toBe('Add your name before the @, like you@gmail.com.');
  expect(emailProblem('sam@gmail')).toBe('Add the end of the address after the @, like @gmail.com.');
  expect(emailProblem('sam@gmail.')).toBe('Add the end of the address after the @, like @gmail.com.');
  expect(emailProblem('sam@gmail.com')).toBeNull();
});

// Umami's replays (rrweb) hide inputs, not text; the line that repeats the typed address carries rrweb's mask class,
// so a replay shows stars instead of the address.
test('the "code sent to <address>" line is hidden from session replays', () => {
  const html = sheetHtml({ returnTo: '/app' });
  expect(html).toMatch(/<p class="[^"]*\brr-mask\b[^"]*"[^>]*data-sent-to/);
});

// The code on its way is kept for the tab, for the page it was asked on.
test('a code on its way is kept for the tab: the same page gets it back for 10 minutes, no other page does', () => {
  const data = new Map<string, string>();
  const win = { sessionStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } } };
  const at = 1_000_000;
  expect(pendingCode(win, '/', at)).toBeNull();
  rememberCode(win, { email: 'a@example.com', returnTo: '/open?try=abc123def456', at, path: '/?from=tiktok' });
  expect(pendingCode(win, '/?from=tiktok', at + 30_000)).toEqual({ email: 'a@example.com', returnTo: '/open?try=abc123def456', at, path: '/?from=tiktok' });
  // another page, or after the code has run out
  expect(pendingCode(win, '/pricing', at + 30_000)).toBeNull();
  expect(pendingCode(win, '/?from=tiktok', at + PENDING_MS)).toBeNull();
  // forgotten once used or given up
  rememberCode(win, null);
  expect(pendingCode(win, '/?from=tiktok', at + 30_000)).toBeNull();
});

test('what the tab kept is checked before it is used: never off the site, never a broken address, never a crash', () => {
  const kept = (v: unknown) => ({ sessionStorage: { getItem: () => (typeof v === 'string' ? v : JSON.stringify(v)), setItem: () => {}, removeItem: () => {} } });
  const ok = { email: 'a@example.com', returnTo: '/', at: 1000, path: '/' };
  expect(pendingCode(kept(ok), '/', 2000)).toEqual(ok);
  expect(pendingCode(kept({ ...ok, returnTo: '//evil.example' }), '/', 2000)).toBeNull();
  expect(pendingCode(kept({ ...ok, returnTo: 'https://evil.example/' }), '/', 2000)).toBeNull();
  expect(pendingCode(kept({ ...ok, email: 'not an address' }), '/', 2000)).toBeNull();
  expect(pendingCode(kept({ ...ok, at: 5000 }), '/', 2000)).toBeNull();
  expect(pendingCode(kept('{not json'), '/', 2000)).toBeNull();
  // storage blocked (a private tab, an app's browser): nothing kept, nothing thrown
  const blocked = { get sessionStorage(): never { throw new Error('blocked'); } };
  expect(() => rememberCode(blocked, ok)).not.toThrow();
  expect(pendingCode(blocked, '/', 2000)).toBeNull();
});

test('an expired code is removed from the tab when it is found (the address does not stay behind)', () => {
  const data = new Map<string, string>();
  const win = { sessionStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); } } };
  const sent = { email: 'reem@example.com', returnTo: '/?try=abc', at: 1_000_000, path: '/open' };
  rememberCode(win, sent);
  // still good, or asked on another page: it stays
  expect(pendingCode(win, '/open', sent.at + PENDING_MS - 1)).toEqual(sent);
  expect(pendingCode(win, '/', sent.at + PENDING_MS - 1)).toBeNull();
  expect(data.size).toBe(1);
  // 10 minutes on: no use any more, and gone, whichever page finds it
  expect(pendingCode(win, '/', sent.at + PENDING_MS)).toBeNull();
  expect(data.size).toBe(0);
  rememberCode(win, sent);
  expect(pendingCode(win, '/open', sent.at + PENDING_MS + 5)).toBeNull();
  expect(data.size).toBe(0);
  // storage that refuses the removal never throws
  const stuck = { sessionStorage: { getItem: () => JSON.stringify(sent), setItem: () => {}, removeItem: () => { throw new Error('blocked'); } } };
  expect(pendingCode(stuck, '/open', sent.at + PENDING_MS)).toBeNull();
});

// ---- the sign-up sheet that "Keep my track" opens ----

test('the sign-up sheet: "Keep your track", one tick that is not ticked, above Google and the code', () => {
  const html = sheetHtml({ returnTo: '/open?try=abc123def456', keep: true });
  expect(html).toContain('>Keep your track<');
  expect(html).toContain('>Email me about my track<');
  expect(html).toContain('A link to play it, a note when your free changes are back, and one idea a week. Stop any time.');
  expect(html).toContain('The tick counts for email and for Google.');
  // one checkbox, never ticked for the person
  expect(html.match(/type="checkbox"/g)).toHaveLength(1);
  expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
  // the order: the tick, Google, "or with a code by email", the address, Send code
  const order = ['data-mail', 'Continue with Google', 'or with a code by email', 'id="signin-email"', '>Send code<'].map((x) => html.indexOf(x));
  expect(order.every((i) => i >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  // Google goes back to the track, with no yes until the tick is ticked
  expect(html).toContain('href="/auth/google?return=%2Fopen%3Ftry%3Dabc123def456"');
});

test('the sign-up sheet in an app\'s own browser has no Google button, and no word about Google', () => {
  const html = sheetHtml({ returnTo: '/open?try=abc123def456', keep: true, noGoogle: true });
  expect(html).toContain('>Email me about my track<');
  expect(html).not.toContain('Google');
});

test('the plain sign-in sheet has no tick and no Google button', () => {
  const html = sheetHtml({ returnTo: '/' });
  expect(html).toContain('>Sign in with your email<');
  expect(html).not.toContain('checkbox');
  expect(html).not.toContain('Google');
});

test('the tick travels in the address: with Google\'s link, and with the code (never in the body)', async () => {
  const { googleHref } = await import('./emailSignIn');
  expect(googleHref('/open?try=abc123def456', false)).toBe('/auth/google?return=%2Fopen%3Ftry%3Dabc123def456');
  // with the yes goes the version of the words this page showed: the server stores the older of that and its own
  expect(googleHref('/open?try=abc123def456', true)).toBe(`/auth/google?return=%2Fopen%3Ftry%3Dabc123def456&mv=${MAIL_CONSENT_VERSION}&mail=1`);
  const calls: Call[] = [];
  await verifyCode('a@example.com', '123456', '/', fakeFetch(200, { ok: true, returnTo: '/' }, calls), true);
  await verifyCode('a@example.com', '123456', '/', fakeFetch(200, { ok: true, returnTo: '/' }, calls));
  expect(calls.map((c) => c.path)).toEqual([`/auth/email/verify?mail=1&mv=${MAIL_CONSENT_VERSION}`, '/auth/email/verify']);
  for (const c of calls) expect(JSON.parse(String(c.init.body))).toEqual({ email: 'a@example.com', code: '123456', return: '/' });
});

test('a code on its way keeps the sheet and its tick for the tab, so a reload at the code step loses neither', () => {
  const store = new Map<string, string>();
  const win = { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } } };
  const at = Date.now();
  rememberCode(win, { email: 'a@example.com', returnTo: '/open?try=abc123def456', at, path: '/', keep: true, mail: true });
  expect(pendingCode(win, '/', at + 1000)).toEqual({ email: 'a@example.com', returnTo: '/open?try=abc123def456', at, path: '/', keep: true, mail: true });
  rememberCode(win, { email: 'a@example.com', returnTo: '/', at, path: '/' });
  expect(pendingCode(win, '/', at + 1000)).toEqual({ email: 'a@example.com', returnTo: '/', at, path: '/' });
  // only a real yes is a yes
  store.set('shawarma.signInCode', JSON.stringify({ email: 'a@example.com', returnTo: '/', at, path: '/', mail: 'true', keep: 1 }));
  expect(pendingCode(win, '/', at + 1000)).toEqual({ email: 'a@example.com', returnTo: '/', at, path: '/' });
});
