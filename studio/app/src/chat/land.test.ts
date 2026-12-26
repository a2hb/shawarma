import { describe, expect, test } from 'vitest';
import type { Proposal } from '@shawarma/shared';
import { cardStatuses, fromStoredChat, type Item } from './chatModel';
import { arrived, canUndo, isOffer, landsByItself, newProposals, replied, requestOf, toLand, waitClock, waitWords, type LandRule } from './land';

const p = (id: string): Proposal => ({ id, baseCode: 'a', code: 'b', summary: ['softer drums'] });
const user = (text: string): Item => ({ kind: 'user', text, selection: null });
const ai = (text: string): Item => ({ kind: 'assistant', text, tools: [] });
const prop = (id: string, live = false): Item => ({ kind: 'proposal', proposal: p(id), ...(live ? { live } : {}) });

describe('the wait', () => {
  test('the clock counts minutes and seconds', () => {
    expect(waitClock(0)).toBe('0:00');
    expect(waitClock(12.9)).toBe('0:12');
    expect(waitClock(75)).toBe('1:15');
    expect(waitClock(-3)).toBe('0:00');
  });
  test('it names the part the newest edit is about, in lower case', () => {
    expect(waitWords(['softer drums'])).toBe('Changing the drums…');
    expect(waitWords(['softer drums', 'a low oud'])).toBe('Changing the oud…');
    expect(waitWords(['busier hats', 'faster'])).toBe('Changing the hats…');
  });
  test('with no edit yet, or none that names a part, it never invents one', () => {
    expect(waitWords([])).toBe('Working on your change…');
    expect(waitWords(['faster', 'an outro'])).toBe('Working on your change…');
  });
});

describe('what lands', () => {
  test('the newest finished change with no decision is kept by itself', () => {
    const items = [user('more'), ai('ok'), prop('a'), user('again'), ai('ok'), prop('b')];
    expect(toLand(items, cardStatuses(items, new Map()))?.id).toBe('b');
  });
  test('a decided one is not; neither is an older one behind it, nor one still being written', () => {
    const items = [user('more'), prop('a'), user('again'), prop('b')];
    expect(toLand(items, cardStatuses(items, new Map([['b', { proposalId: 'b', status: 'accepted' as const }]])))).toBeNull();
    expect(toLand(items, cardStatuses(items, new Map([['b', { proposalId: 'b', status: 'reverted' as const }]])))).toBeNull();
    const writing = [user('more'), prop('a', true)];
    expect(toLand(writing, cardStatuses(writing, new Map()))).toBeNull();
    expect(toLand([], new Map())).toBeNull();
  });
});

describe('a change found in the stored chat', () => {
  type P = Extract<Item, { kind: 'proposal' }>;
  const stored = (id: string, o: { lands?: boolean; at?: string; partial?: boolean } = {}): P =>
    ({ kind: 'proposal', proposal: { ...p(id), ...(o.partial ? { partial: true } : {}) }, stored: { ...(o.at ? { at: o.at } : {}), ...(o.lands ? { lands: true } : {}) } });
  const rule = (o: Partial<LandRule> = {}): LandRule => ({ arrivedHere: new Set(), newestVersionAt: '2026-11-10T10:00:00.000Z', ...o });
  const after = '2026-11-10T10:05:00.000Z';
  const before = '2026-11-10T09:55:00.000Z';

  test('kept by itself only when the server marked it, it is whole, and nothing was saved since', () => {
    expect(landsByItself(stored('a', { lands: true, at: after }), rule())).toBe(true);
    expect(landsByItself(stored('a', { lands: true, at: after }), rule({ newestVersionAt: null }))).toBe(true);
  });
  test('nothing made before this release is ever kept by itself: it has no mark', () => {
    expect(landsByItself(stored('old', { at: after }), rule())).toBe(false);
    expect(landsByItself(stored('old'), rule({ newestVersionAt: null }))).toBe(false);
    const items = [user('more'), ai('ok'), stored('old', { at: after })];
    expect(toLand(items, cardStatuses(items, new Map()), rule())).toBeNull();
    expect(toLand(items, cardStatuses(items, new Map()))?.id).toBe('old');   // it is still the undecided one
  });
  test('a stopped or cut one (partial) is not', () => {
    expect(landsByItself(stored('a', { lands: true, at: after, partial: true }), rule())).toBe(false);
  });
  test('one older than the newest saved version is not (the person saved since), nor one with no time', () => {
    expect(landsByItself(stored('a', { lands: true, at: before }), rule())).toBe(false);
    expect(landsByItself(stored('a', { lands: true, at: '2026-11-10T10:00:00.000Z' }), rule())).toBe(false);
    expect(landsByItself(stored('a', { lands: true }), rule())).toBe(false);
  });
  test('one this page saw arrive is kept, whatever the stored chat says of it (a reply picked up after a wait)', () => {
    expect(landsByItself(stored('a', { partial: true }), rule({ arrivedHere: new Set(['a']) }))).toBe(true);
    expect(landsByItself(prop('live') as P, rule())).toBe(true);   // streamed in this visit: never from the stored chat
    const items = [user('more'), stored('a', { at: before })];
    expect(toLand(items, cardStatuses(items, new Map()), rule({ arrivedHere: new Set(['a']) }))?.id).toBe('a');
  });
});

describe('Try another', () => {
  test("asks the change's own request again", () => {
    const items = [user('first'), ai('ok'), prop('a'), user('softer drums please'), ai('Softer.'), prop('b')];
    expect(requestOf(items, 'b')).toBe('softer drums please');
    expect(requestOf(items, 'a')).toBe('first');
  });
  test('nothing when the request is not in the chat', () => {
    expect(requestOf([prop('a')], 'a')).toBeNull();
    expect(requestOf([user('x'), prop('a'), prop('b')], 'b')).toBeNull();
    expect(requestOf([user('x')], 'nope')).toBeNull();
  });
});

describe('picking a lost reply up', () => {
  test('a reply is there when the stored chat has words, a change or an error that the page did not have', () => {
    const had = [user('a'), ai('x'), prop('p1')];
    expect(replied(had, [...had, user('b')])).toBe(false);                 // only the message arrived
    expect(replied(had, [...had, user('b'), ai('')])).toBe(false);         // an empty placeholder is no reply
    expect(replied(had, [...had, user('b'), ai('Done.')])).toBe(true);
    expect(replied(had, [...had, user('b'), prop('p2')])).toBe(true);
    expect(replied(had, [...had, user('b'), { kind: 'error', text: 'no' }])).toBe(true);
    expect(replied([...had, user('b'), prop('p2', true)], [...had, user('b')])).toBe(false);   // one still being written is not counted
  });
  test('the message arrived when the stored chat has one more of the person\'s messages', () => {
    expect(arrived([user('a'), ai('x')], [user('a'), ai('x'), user('b')])).toBe(true);
    expect(arrived([user('a'), ai('x')], [user('a'), ai('x')])).toBe(false);
  });
  test('the changes it brought are the ones the page did not have (one it saw being written counts)', () => {
    expect(newProposals([prop('a'), prop('b', true)], [prop('a'), prop('b'), prop('c')])).toEqual(['b', 'c']);
    expect(newProposals([prop('a')], [prop('a')])).toEqual([]);
  });
});

test('only a kept change with a version under it can be undone from the bar', () => {
  expect(canUndo({ proposalId: 'a', status: 'accepted', versionId: 'v2', previousVersionId: 'v1' })).toBe(true);
  expect(canUndo({ proposalId: 'a', status: 'accepted', versionId: 'v1', previousVersionId: null })).toBe(false);
  expect(canUndo({ proposalId: 'a', status: 'reverted', versionId: 'v3' })).toBe(false);
  expect(canUndo(undefined)).toBe(false);
});

// ---- an offered version (the day-3 come-back mail's): a machine-made change is never saved by itself
describe('an offered version', () => {
  const p: Proposal = { id: 'offer-1', baseCode: 'a', code: 'b', summary: ['slower'] };
  const offer = (stored: object = {}): Extract<Item, { kind: 'proposal' }> => ({ kind: 'proposal', proposal: p, stored: { at: '2026-12-04T10:00:00.000Z', offer: true, ...stored } });
  test('is read from the stored chat by its mark', () => {
    const { items } = fromStoredChat([{ role: 'assistant', text: 'A new version', offer: 'offer-1' } as never, { role: 'proposal', ...p, at: '2026-12-04T10:00:00.000Z', offer: 'offer-1' } as never]);
    const it = items.find((x) => x.kind === 'proposal')!;
    expect(isOffer(it)).toBe(true);
    expect(isOffer({ kind: 'proposal', proposal: p, stored: { lands: true } })).toBe(false);
    expect(isOffer({ kind: 'proposal', proposal: p })).toBe(false);
  });
  test('never lands by itself: not with no version saved since, not even if a server marked it `lands` too', () => {
    expect(landsByItself(offer(), { arrivedHere: new Set(), newestVersionAt: null })).toBe(false);
    expect(landsByItself(offer({ lands: true }), { arrivedHere: new Set(), newestVersionAt: '2026-12-01T10:00:00.000Z' })).toBe(false);
    expect(landsByItself(offer({ lands: true }), { arrivedHere: new Set(['offer-1']), newestVersionAt: null })).toBe(false);
    expect(toLand([offer({ lands: true })], new Map([['offer-1', 'pending']]), { arrivedHere: new Set(), newestVersionAt: null })).toBeNull();
  });
  test('has no request to ask again: "Try another" would re-send an old message of the person and spend a free change', () => {
    const items: Item[] = [user('add a clap'), ai('A new version of your track'), offer()];
    expect(requestOf(items, 'offer-1')).toBeNull();
    // a chat change keeps its request
    expect(requestOf([user('add a clap'), { kind: 'proposal', proposal: { ...p, id: 'x' } }], 'x')).toBe('add a clap');
  });
});
