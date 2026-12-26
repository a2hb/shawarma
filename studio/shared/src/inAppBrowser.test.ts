import { expect, test } from 'vitest';
import { inAppBrowser, openInBrowserUrl, platformOf } from './inAppBrowser';

// user agents as the apps send them (2024-2026)
const UA = {
  tiktokIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/en Region/SA BytedanceWebview/d8a21c6',
  tiktokAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0 Mobile Safari/537.36 trill_360401 BytedanceWebview/d8a21c6',
  tiktokPlain: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 TikTok 34.1.0',
  instagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 305.0.0.34.110 (iPhone15,3; iOS 17_0; en_US; en)',
  instagramAndroid: 'Mozilla/5.0 (Linux; Android 13; SM-S911B Build/TP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118 Mobile Safari/537.36 Instagram 305.0.0.0 Android',
  facebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBDV/iPhone15,3;FBMD/iPhone;FBSN/iOS;FBSV/17.0;FBSS/3;FBID/phone;FBLC/en_US;FBOP/5;FBAV/430.0]',
  facebookAndroid: 'Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/430.0.0.0;]',
  messenger: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/MessengerForiOS;FBAV/440.0]',
  threads: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Barcelona 289.0.0.77.109',
  snapchat: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/12.60.0.40 (like Safari/8617.1.17.10.12, panda)',
  linkedin: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29.8562',
  twitter: 'Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118 Mobile Safari/537.36 TwitterAndroid',
  pinterest: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [Pinterest/iOS]',
  line: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.17.0',
  wechat: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.47(0x18002f2c) NetType/WIFI Language/en',
  webview: 'Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/118 Mobile Safari/537.36',
  safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  chromeIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0; rv:131.0) Gecko/20100101 Firefox/131.0',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36',
};

test('spots each in-app browser by name', () => {
  expect(inAppBrowser(UA.tiktokIphone)).toBe('tiktok');
  expect(inAppBrowser(UA.tiktokAndroid)).toBe('tiktok');
  expect(inAppBrowser(UA.tiktokPlain)).toBe('tiktok');
  expect(inAppBrowser(UA.instagram)).toBe('instagram');
  expect(inAppBrowser(UA.instagramAndroid)).toBe('instagram');
  expect(inAppBrowser(UA.facebook)).toBe('facebook');
  expect(inAppBrowser(UA.facebookAndroid)).toBe('facebook');
  expect(inAppBrowser(UA.messenger)).toBe('messenger');
  expect(inAppBrowser(UA.threads)).toBe('threads');
  expect(inAppBrowser(UA.snapchat)).toBe('snapchat');
  expect(inAppBrowser(UA.linkedin)).toBe('linkedin');
  expect(inAppBrowser(UA.twitter)).toBe('twitter');
  expect(inAppBrowser(UA.pinterest)).toBe('pinterest');
  expect(inAppBrowser(UA.line)).toBe('line');
  expect(inAppBrowser(UA.wechat)).toBe('wechat');
  expect(inAppBrowser(UA.webview)).toBe('webview');
});

test('real browsers are left alone', () => {
  for (const ua of [UA.safari, UA.chromeIos, UA.chromeAndroid, UA.samsung, UA.firefox, UA.mac, '', null, undefined]) expect(inAppBrowser(ua), String(ua)).toBeNull();
});

test('the platform decides the way out', () => {
  expect(platformOf(UA.tiktokIphone)).toBe('ios');
  expect(platformOf(UA.tiktokAndroid)).toBe('android');
  expect(platformOf(UA.mac)).toBe('other');
});

test('Android: an intent for Chrome, falling back to the same page; iPhone: Safari', () => {
  expect(openInBrowserUrl('https://shawarma.example/go/tiktok?x=1', 'android')).toBe(
    'intent://shawarma.example/go/tiktok?x=1#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fshawarma.example%2Fgo%2Ftiktok%3Fx%3D1;end');
  expect(openInBrowserUrl('https://shawarma.example/', 'ios')).toBe('x-safari-https://shawarma.example/');
  expect(openInBrowserUrl('http://localhost:5173/open?demo=a', 'ios')).toBe('x-safari-http://localhost:5173/open?demo=a');
  expect(openInBrowserUrl('https://shawarma.example/', 'other')).toBeNull();
});
