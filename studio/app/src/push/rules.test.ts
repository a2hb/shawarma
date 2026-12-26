// The install card and the ask for messages: when, once, which platforms, never in in-app browsers.
import { expect, test } from 'vitest';
import { appAsk, installWay, isIos, pushPossible, type AskState, type Device } from './rules';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0',
  tiktok: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_34.1.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/en Region/SA',
  snapchat: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/13.10.0.40 (like Safari/8617.2.4.10.8, panda)',
  instagram: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 350.0.0.0',
};
const dev = (ua: string, o: Partial<Device> = {}): Device => ({ ua, touchPoints: ua === UA.ipad ? 5 : 0, standalone: false, canPrompt: false, pushApi: true, ...o });
const state = (device: Device, o: Partial<AskState> = {}): AskState => ({
  device, moment: true, memory: {}, showing: null, installShownThisVisit: false,
  push: { on: true, permission: 'default', subscribed: false }, ...o,
});

test('platforms: Chromium with its offer gets the button; iPhone and iPad get the two steps; others nothing', () => {
  expect(installWay(dev(UA.android, { canPrompt: true }))).toBe('prompt');
  expect(installWay(dev(UA.desktop, { canPrompt: true }))).toBe('prompt');
  expect(installWay(dev(UA.iphone))).toBe('ios');
  expect(installWay(dev(UA.ipad))).toBe('ios');
  expect(isIos(UA.mac, 0)).toBe(false);
  expect(installWay(dev(UA.mac, { touchPoints: 0 }))).toBeNull();
  expect(installWay(dev(UA.firefox))).toBeNull();
  // Chromium that did not offer (installed already, or not yet eligible): no card
  expect(installWay(dev(UA.android))).toBeNull();
  // the installed app itself
  expect(installWay(dev(UA.iphone, { standalone: true }))).toBeNull();
  expect(installWay(dev(UA.android, { canPrompt: true, standalone: true }))).toBeNull();
});

test('in-app browsers (TikTok, Snapchat, Instagram) cannot install: neither card shows there', () => {
  for (const ua of [UA.tiktok, UA.snapchat, UA.instagram]) {
    expect(installWay(dev(ua, { canPrompt: true }))).toBeNull();
    expect(pushPossible(dev(ua))).toBe(false);
    expect(appAsk(state(dev(ua, { canPrompt: true })))).toBeNull();
  }
});

test('when: only at the moment (a kept change, the chat settled); never on the first screen', () => {
  expect(appAsk(state(dev(UA.iphone), { moment: false }))).toBeNull();
  expect(appAsk(state(dev(UA.iphone)))).toBe('install');
});

test('once: shown on this device before, it does not come back; on screen now, it stays until answered', () => {
  const d = dev(UA.iphone);
  expect(appAsk(state(d, { memory: { install: '2026-11-16' } }))).toBeNull();
  expect(appAsk(state(d, { memory: { install: '2026-11-16' }, showing: 'install' }))).toBe('install');
});

test('messages: asked in the installed app; on an iPhone never in Safari itself (it cannot take them)', () => {
  expect(appAsk(state(dev(UA.iphone, { standalone: true })))).toBe('push');
  expect(pushPossible(dev(UA.iphone))).toBe(false);
  expect(appAsk(state(dev(UA.iphone), { memory: { install: 'x' } }))).toBeNull();
});

test('messages on desktop or Android without installing: when the install card is not due there', () => {
  expect(appAsk(state(dev(UA.desktop)))).toBe('push');
  expect(appAsk(state(dev(UA.firefox)))).toBe('push');
  // with the install offer: the install card first; after it was shown, the ask waits for another visit
  const d = dev(UA.android, { canPrompt: true });
  expect(appAsk(state(d))).toBe('install');
  expect(appAsk(state(d, { memory: { install: 'x' }, installShownThisVisit: true }))).toBeNull();
  expect(appAsk(state(d, { memory: { install: 'x' } }))).toBe('push');
});

test('messages: never when off at the server, blocked, unsupported, already on, or asked before', () => {
  const d = dev(UA.desktop);
  expect(appAsk(state(d, { push: { on: false, permission: 'default', subscribed: false } }))).toBeNull();
  expect(appAsk(state(d, { push: { on: true, permission: 'denied', subscribed: false } }))).toBeNull();
  expect(appAsk(state(d, { push: { on: true, permission: 'unsupported', subscribed: false } }))).toBeNull();
  expect(appAsk(state(d, { push: { on: true, permission: 'granted', subscribed: true } }))).toBeNull();
  expect(appAsk(state(dev(UA.desktop, { pushApi: false })))).toBeNull();
  expect(appAsk(state(d, { memory: { push: 'x' } }))).toBeNull();
  expect(appAsk(state(d, { memory: { push: 'x' }, showing: 'push' }))).toBe('push');
});
