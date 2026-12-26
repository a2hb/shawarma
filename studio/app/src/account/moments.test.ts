// The moments the app sends for the Week 2 table: first sound once per account and browser, the limit card once
// per page load, every opening of the upgrade box; the two taps are also Umami events with nothing personal.
import { expect, test } from 'vitest';
import { firstSoundKey, noteFirstSound, noteLimitShown, noteUpgradeTapped, type Moment, type MomentDeps } from './moments';

function deps(ok = true) {
  const sent: Moment[] = [];
  const counted: [string, Record<string, string>][] = [];
  const store = new Map<string, string>();
  const d: MomentDeps = {
    send: async (k) => { sent.push(k); return ok; },
    count: (e, data) => { counted.push([e, data]); },
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } },
  };
  return { d, sent, counted, store };
}

test('first sound: sent once, then remembered for that account in this browser', async () => {
  const x = deps();
  await noteFirstSound('u1', x.d);
  await noteFirstSound('u1', x.d);
  expect(x.sent).toEqual(['first_sound']);
  expect(x.store.get(firstSoundKey('u1'))).toBe('1');
  // another account on the same browser is its own
  await noteFirstSound('u2', x.d);
  expect(x.sent).toEqual(['first_sound', 'first_sound']);
  expect(x.counted).toEqual([]);
});

test('first sound: a failed send is tried again at the next play; no storage still sends', async () => {
  const x = deps(false);
  await noteFirstSound('u1', x.d);
  await noteFirstSound('u1', x.d);
  expect(x.sent).toEqual(['first_sound', 'first_sound']);
  expect(x.store.size).toBe(0);
  const y = deps();
  await noteFirstSound('u1', { ...y.d, storage: null });
  expect(y.sent).toEqual(['first_sound']);
});

test('limit shown: once per account and code in a page load, to the server and to Umami with the code only', () => {
  const x = deps();
  const seen = new Set<string>();
  noteLimitShown('u1', 'pro_required', x.d, seen);
  noteLimitShown('u1', 'pro_required', x.d, seen);
  noteLimitShown('u1', 'taste_cap', x.d, seen);
  expect(x.sent).toEqual(['limit_shown', 'limit_shown']);
  expect(x.counted).toEqual([['limit-shown', { code: 'pro_required' }], ['limit-shown', { code: 'taste_cap' }]]);
});

test('upgrade tapped: every opening, with no data', () => {
  const x = deps();
  noteUpgradeTapped(x.d);
  noteUpgradeTapped(x.d);
  expect(x.sent).toEqual(['upgrade_tapped', 'upgrade_tapped']);
  expect(x.counted).toEqual([['upgrade-open', {}], ['upgrade-open', {}]]);
});
