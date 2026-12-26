import fs from 'node:fs';
import { expect, test } from 'vitest';
import { inAppBrowser } from './inAppBrowser';
import { isAutomated, isMonitor, MONITOR_UA_TOKEN } from './monitor';

const TIKTOK_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 JsSdk/2.0 NetType/4G Channel/App Store ByteLocale/en Region/SA';

test('a check with the token is a monitor and still TikTok\'s browser to the page', () => {
  const ua = `${TIKTOK_IPHONE} ${MONITOR_UA_TOKEN}/1 (uptime-check)`;
  expect(isMonitor(ua)).toBe(true);
  expect(inAppBrowser(ua)).toBe('tiktok');
  expect(isMonitor('Mozilla/5.0 (Linux; Android 14) Chrome/155.0 Mobile Safari/537.36 shawarma-agent-check')).toBe(true);
});

test('real visitors are not monitors', () => {
  for (const ua of [TIKTOK_IPHONE, 'TikTok 47.4.0 rv:474032 (iPhone; iOS 27.2; fr_MA) Cronet', 'Mozilla/5.0 (Macintosh) Safari/605.1.15', '', null, undefined]) {
    expect(isMonitor(ua)).toBe(false);
  }
});

test('public/vitals.js knows the same tokens (it runs before any module and cannot import this)', () => {
  const vitals = fs.readFileSync(new URL('../../app/public/vitals.js', import.meta.url), 'utf8');
  expect(vitals).toContain(String.raw`/\bShawarmaMonitor\b|\bshawarma-agent-check\b/i`);
  expect(vitals).toContain('/thirdLandingPageFeInfra|HeadlessChrome/');
});

test('automated visitors: the two user agents that are never a person', () => {
  expect(isAutomated('Mozilla/5.0 (Linux; Android 10) thirdLandingPageFeInfra Chrome/120.0 Mobile')).toBe(true);
  expect(isAutomated('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36')).toBe(true);
  for (const ua of [TIKTOK_IPHONE, 'Mozilla/5.0 (Linux; Android 8.0.0; SM-G950F) AppleWebKit/537.36 Chrome/88.0.4324.93 Mobile Safari/537.36', '', null, undefined]) {
    expect(isAutomated(ua)).toBe(false);   // an old Chrome on Android is a person: never filtered by version
  }
});
