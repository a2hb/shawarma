import { expect, test } from 'vitest';
import { beforeEach } from 'vitest';
import { clearAllDrafts, clearDraft, draftTime, loadDraft, setDraftOwner, syncDraft } from './drafts';

/** In-memory Storage stand-in (the unit tests run in Node). */
function memory(): Storage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

// drafts belong to the signed-in account; most tests run as one account
beforeEach(() => setDraftOwner('user-a', memory()));

test('a draft is kept while the buffer differs from the saved code, and dropped when it matches', () => {
  const storage = memory();
  const now = new Date('2026-10-12T10:00:00Z');
  syncDraft('p', 's("bd sd")', 's("bd")', { storage, now });
  expect(loadDraft('p', 's("bd")', storage)).toEqual({ code: 's("bd sd")', at: now.toISOString() });
  expect(loadDraft('other', 's("bd")', storage)).toBeNull();
  // saved elsewhere meanwhile: a draft equal to the saved code is not offered
  expect(loadDraft('p', 's("bd sd")', storage)).toBeNull();
  syncDraft('p', 's("bd")', 's("bd")', { storage });
  expect(storage.map.size).toBe(0);
});

test('keepWhenClean leaves an offered draft alone; clearDraft removes it', () => {
  const storage = memory();
  syncDraft('p', 'edited', 'saved', { storage });
  syncDraft('p', 'saved', 'saved', { storage, keepWhenClean: true });
  expect(loadDraft('p', 'saved', storage)?.code).toBe('edited');
  clearDraft('p', storage);
  expect(loadDraft('p', 'saved', storage)).toBeNull();
});

test('corrupt entries and storage errors are ignored', () => {
  const storage = memory();
  syncDraft('p', 'a', 'b', { storage });
  const [k] = [...storage.map.keys()];
  storage.setItem(k, '{not json');
  expect(loadDraft('p', 'x', storage)).toBeNull();
  storage.setItem(k, JSON.stringify({ code: 5 }));
  expect(loadDraft('p', 'x', storage)).toBeNull();
  const full = { ...memory(), setItem: () => { throw new Error('QuotaExceededError'); } } as Storage;
  expect(() => syncDraft('p', 'a', 'b', { storage: full })).not.toThrow();
});

test('draftTime reads naturally', () => {
  const now = new Date(2026, 9, 12, 15, 0);
  expect(draftTime(new Date(2026, 9, 12, 14, 5).toISOString(), now)).toMatch(/^today at /);
  expect(draftTime(new Date(2026, 9, 11, 9, 12).toISOString(), now)).toMatch(/^yesterday at /);
  expect(draftTime('nope', now)).toBe('earlier');
});

test('another account on the same browser never sees the last one\'s drafts, even for a track of the same name', () => {
  const storage = memory();
  setDraftOwner('user-a', storage);
  syncDraft('simple-beat', 'a private edit', 'saved A', { storage });
  expect(loadDraft('simple-beat', 'saved A', storage)?.code).toBe('a private edit');
  // B signs in on this browser: A's drafts are gone, not offered
  setDraftOwner('user-b', storage);
  expect(loadDraft('simple-beat', 'saved B', storage)).toBeNull();
  expect([...storage.map.keys()].some((k) => k.startsWith('shawarma.draft.'))).toBe(false);
  // and back to A: still nothing (the draft was removed, not hidden)
  setDraftOwner('user-a', storage);
  expect(loadDraft('simple-beat', 'saved A', storage)).toBeNull();
});

test('drafts from before accounts were in the key are dropped, never offered', () => {
  const storage = memory();
  storage.setItem('shawarma.draft.simple-beat', JSON.stringify({ code: 'whose?', at: '2026-11-01T10:00:00Z' }));
  storage.setItem('shawarma.lang', 'ar');
  setDraftOwner('user-b', storage);
  expect(loadDraft('simple-beat', 'saved', storage)).toBeNull();
  expect(storage.getItem('shawarma.draft.simple-beat')).toBeNull();
  expect(storage.getItem('shawarma.lang')).toBe('ar');
});

test('a stored draft whose owner differs is ignored', () => {
  const storage = memory();
  setDraftOwner('user-a', storage);
  syncDraft('p', 'edit', 'saved', { storage });
  const [k] = [...storage.map.keys()];
  storage.setItem(k, JSON.stringify({ code: 'edit', at: '2026-11-01T10:00:00Z', owner: 'user-b' }));
  expect(loadDraft('p', 'saved', storage)).toBeNull();
});

test('signed out (no account): nothing is stored or offered; sign-out clears every draft', () => {
  const storage = memory();
  setDraftOwner('user-a', storage);
  syncDraft('p', 'edit', 'saved', { storage });
  storage.setItem('shawarma.lang', 'en');
  clearAllDrafts(storage);
  expect([...storage.map.keys()]).toEqual(['shawarma.lang']);
  // the page's last flush as it leaves writes nothing back
  syncDraft('p', 'edit', 'saved', { storage });
  expect([...storage.map.keys()]).toEqual(['shawarma.lang']);
  setDraftOwner(null, storage);
  syncDraft('p', 'edit', 'saved', { storage });
  expect(loadDraft('p', 'saved', storage)).toBeNull();
  expect([...storage.map.keys()]).toEqual(['shawarma.lang']);
});
