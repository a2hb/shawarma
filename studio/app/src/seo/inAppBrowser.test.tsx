import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Landing } from '../landing/Landing';
import { pageUrl, returnOf, wayOutFor, wayOutHtml } from './inAppBrowser';

test('the way out on Android: one tap to Chrome, the same page without the server marker', () => {
  const html = wayOutHtml('tiktok', 'android', 'https://shawarma.example/go/tiktok?inapp=1&x=1');
  expect(html).toContain("TikTok's browser can't sign in with Google.");
  expect(html).toContain('href="intent://shawarma.example/go/tiktok?x=1#Intent;scheme=https;package=com.android.chrome;');
  expect(html).toContain('>Open in Chrome</a>');
  expect(html).toContain('Or tap <strong>•••</strong> then <strong>Open in browser</strong>');
});

test('the way out on iPhone: Open in Safari, and always the hint with its pointer', () => {
  const html = wayOutHtml('instagram', 'ios', 'https://shawarma.example/');
  expect(html).toContain("Instagram's browser can't sign in with Google.");
  expect(html).toContain('href="x-safari-https://shawarma.example/">Open in Safari</a>');
  expect(html).toContain('Or tap <strong>•••</strong> then <strong>Open in browser</strong>');
  expect(html).toMatch(/class="ic ic-4 inapp-pointer"[^>]*aria-hidden="true"/);
  // elsewhere (an in-app browser on a desktop) just the hint
  const other = wayOutHtml('webview', 'other', 'https://shawarma.example/');
  expect(other).toContain("This app's browser");
  expect(other).not.toContain('ld-pill');
  expect(other).toContain('Tap <strong>•••</strong>');
});

test('pageUrl drops only inapp=1; returnOf keeps a path on this site', () => {
  expect(pageUrl('https://shawarma.example/open?demo=a&inapp=1')).toBe('https://shawarma.example/open?demo=a');
  expect(returnOf('/auth/google?return=%2Fopen%3Fdemo%3Da')).toBe('/open?demo=a');
  expect(returnOf('/auth/google')).toBe('/');
  expect(returnOf('/auth/google?return=%2F%2Fevil.example')).toBe('/');
  expect(returnOf(null)).toBe('/');
});

test('the landing offers Continue with email next to Google, in the same sign-in row', () => {
  const html = renderToStaticMarkup(<Landing signInHref="/auth/google" />);
  // one row: the label, Google, email (installSignIn moves email first, after the label, in in-app browsers)
  const row = html.match(/<div class="ld-cta ld-cta-quiet">([\s\S]*?)<\/div>/)?.[1] ?? '';
  expect(row).toMatch(/^<span class="ld-cta-label">Have an account\?<\/span><a class="ld-pill ld-pill-line ld-google" href="\/auth\/google">[\s\S]*Continue with Google<\/a><button type="button" class="ld-pill ld-pill-line ld-email" data-email-signin="">Continue with email<\/button>$/);
  expect(html.match(/data-email-signin=""/g)).toHaveLength(1);
  expect(html).not.toContain('data-x=');
  // the row is by the price; the header's Sign in is on the first screen, and in an app's browser it opens the sheet with
  // the email way first (data-signin-sheet, inAppBrowser.ts)
  expect(html.slice(0, html.indexOf('</header>'))).toContain('data-signin-sheet');
  expect(html.indexOf('data-try=')).toBeLessThan(html.indexOf('class="ld-cta ld-cta-quiet"'));
  expect(html.indexOf('class="ld-cta ld-cta-quiet"')).toBeGreaterThan(html.indexOf('id="hm-price"'));
  // the song box is in the page itself (prerendered), with the one loud button
  expect(html).toMatch(/<form class="ld-prompt" data-try="true" noValidate="">/);
  expect(html).toMatch(/<button type="submit" class="ld-make">Make my track<\/button>/);
  // before the editor opens: neither
  const soon = renderToStaticMarkup(<Landing signInHref="/auth/google" comingSoon />);
  expect(soon).not.toContain('data-email-signin');
});

test('the sheet\'s way out leads where the sign-in leads: Keep this track opens the track in the real browser', () => {
  const here = 'https://shawarma.example/?from=tiktok';
  const toTrack = wayOutFor('tiktok', 'ios', here, '/open?try=abc123def456');
  expect(toTrack).toContain('x-safari-https://shawarma.example/open?try=abc123def456');
  const android = wayOutFor('tiktok', 'android', here, '/open?try=abc123def456');
  expect(android).toContain('intent://shawarma.example/open?try=abc123def456');
  // a sign-in with nowhere special to go keeps the page the visitor is on
  expect(wayOutFor('tiktok', 'ios', 'https://shawarma.example/pricing', '/')).toContain('x-safari-https://shawarma.example/pricing');
  // never out of this site
  expect(wayOutFor('tiktok', 'ios', here, '//evil.example/x')).toContain('x-safari-https://shawarma.example/?from=tiktok');
});

test('the public template lets a soft keyboard resize the page, as the app\'s does', () => {
  const html = readFileSync(new URL('../../site/index.html', import.meta.url), 'utf8');
  expect(html).toMatch(/<meta name="viewport" content="[^"]*interactive-widget=resizes-content/);
});
