import { expect, test } from 'vitest';
import type { InspectReport } from '@shawarma/shared';
import type { StoredChat } from '../api';
import { cardStatuses, errorItem, fromStoredChat, limitFromStatus, liveFeelAt, quickActions, settleProposal, toolLine, upsertLive, usd, withdrawRefused, withCard, withFeel, withSound, withSteered } from './chatModel';

const p = (id: string) => ({ id, baseCode: 'a', code: 'b', summary: ['s'] });

test('stored chat: proposals keep their id (legacy ones get their position), the newest decision wins', () => {
  const chat: StoredChat[] = [
    { role: 'user', text: 'hi', selection: { from: 0, to: 2 }, scope: 'Line 1' },
    { role: 'assistant', text: 'ok' },
    { role: 'proposal', baseCode: 'a', code: 'b', summary: ['old'] },
    { role: 'proposal', ...p('p2') },
    { role: 'decision', proposalId: 'p2', status: 'rejected' },
    { role: 'decision', proposalId: 'p2', status: 'accepted', accepted: 1, total: 1 },
  ];
  const { items, decisions } = fromStoredChat(chat);
  expect(items.map((i) => i.kind)).toEqual(['user', 'assistant', 'proposal', 'proposal']);
  expect(items[0]).toMatchObject({ scope: 'Line 1', selection: { from: 0, to: 2 } });
  expect(items[2]).toMatchObject({ proposal: { id: 'legacy-2' } });
  expect(decisions.get('p2')).toMatchObject({ status: 'accepted' });
});

test('only the newest undecided proposal is pending; older ones are superseded; live ones are live', () => {
  const items = [
    { kind: 'proposal' as const, proposal: p('a') },
    { kind: 'proposal' as const, proposal: p('b') },
    { kind: 'proposal' as const, proposal: p('c') },
  ];
  expect([...cardStatuses(items, new Map()).values()]).toEqual(['superseded', 'superseded', 'pending']);
  const decided = new Map([['c', { proposalId: 'c', status: 'accepted' as const }]]);
  expect([...cardStatuses(items, decided).values()]).toEqual(['superseded', 'superseded', 'accepted']);
  const withLive = upsertLive(items, p('d'));
  expect(cardStatuses(withLive, new Map()).get('d')).toBe('live');
  expect(cardStatuses(withLive, new Map()).get('c')).toBe('pending');
});

test('live proposals update in place and settle into one final card', () => {
  let items = upsertLive([], { ...p('x'), summary: ['one'] });
  items = upsertLive(items, { ...p('x'), summary: ['one', 'two'] });
  expect(items).toHaveLength(1);
  items = settleProposal(items, { ...p('x'), summary: ['one', 'two'], partial: true });
  expect(items).toEqual([{ kind: 'proposal', proposal: { ...p('x'), summary: ['one', 'two'], partial: true } }]);
});

test('quick actions follow the sections and the checks', () => {
  const report = (over: Partial<InspectReport>): InspectReport => ({
    ok: true, map: null, checkedCycles: 0, issues: [], sectionEventCounts: [], sounds: [], ...over,
  });
  expect(quickActions(null)).toEqual(['Vary the drums', 'Add a breakdown', 'Listen and tell me what\'s muddy']);
  const map = { cps: 0.5, totalCycles: 8, durationSec: 16, sections: [
    { index: 0, label: 'Intro', startCycle: 0, cycles: 4, startSec: 0, endSec: 8 },
    { index: 1, label: 'Verse 2', startCycle: 4, cycles: 4, startSec: 8, endSec: 16 },
  ] };
  expect(quickActions(report({ map }))).toContain('Add a breakdown after Verse 2');
  expect(quickActions(report({ issues: [{ kind: 'no_events', message: 'silent' }] }))[0]).toBe('Fix what is wrong with the track');
  expect(quickActions(report({ ok: false, error: 'x' }))[0]).toBe('Fix what is wrong with the track');
});

test('usd', () => {
  expect(usd(0.0123)).toBe('$0.012');
  expect(usd(1.5)).toBe('$1.50');
});

test('a section label made of code is named by its number; spend shows cents', () => {
  const map = { sections: [{ label: 'Intro' }, { label: 'stack(padLayer, drone, melody)' }] };
  expect(quickActions({ ok: true, issues: [], map } as unknown as InspectReport)).toContain('Add a breakdown after section 2');
  expect(usd(0)).toBe('$0.00');
});

test('a word every section starts with stays out of the sentence, as in the player', () => {
  const map = { sections: [{ label: 'scene: Tavern' }, { label: 'scene: Rest' }] };
  expect(quickActions({ ok: true, issues: [], map } as unknown as InspectReport)).toContain('Add a breakdown after Rest');
});

test('sounds picked in the Sounds tab build up the message', () => {
  expect(withSound('', 's("bd")')).toBe('Add `s("bd")`');
  expect(withSound('Add `s("bd")`  ', 's("hh")')).toBe('Add `s("bd")` and `s("hh")`');
  expect(withSound('use a kick', 's("bd")')).toBe('use a kick and `s("bd")`');
});

test('a failed turn saved with the raw API error shows as a plain error, with a way to Settings for a bad key', () => {
  const raw = '401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"},"request_id":"req_1"}';
  const { items } = fromStoredChat([{ role: 'user', text: 'hi' }, { role: 'assistant', text: `[error] ${raw}` }] as never);
  expect(items[1]).toEqual({ kind: 'error', text: "Your API key doesn't work with Anthropic. Check the key in Settings → Chat.", auth: true });
  expect(errorItem('The reply was cut off (max tokens).')).toEqual({ kind: 'error', text: 'The reply was cut off (max tokens).' });
});

test('tool activity in plain words; edits are left to the proposal card', () => {
  // the summaries as server/src/ai/agent.ts emits them
  expect(toolLine('check_code', '0 notes')).toBe('Checked the track: no problems');
  expect(toolLine('check_code', 'auto-check: 0 issues')).toBe('Checked the track: no problems');
  expect(toolLine('check_code', '1 notes')).toBe('Checked the track: 1 warning (see Log)');
  expect(toolLine('check_code', 'auto-check: 3 issues')).toBe('Checked the track: 3 warnings (see Log)');
  expect(toolLine('check_code', 'errors found')).toBe('Checked the track: it does not run yet');
  expect(toolLine('check_code', 'auto-check: errors found')).toBe('Checked the track: it does not run');
  expect(toolLine('check_code', 'auto-check: the code does not run, fixing it')).toBe('The track does not run yet, fixing it');
  expect(toolLine('propose_edit', 'Add a hi-hat on the off-beats')).toBeNull();   // the card lists each change
  expect(toolLine('query_events', '12 events')).toBe('Looked at what plays when');
  expect(toolLine('query_events', '400 events (clipped)')).toBe('Looked at what plays when');
  expect(toolLine('request_audio_analysis', 'rendering 0-8s')).toBe('Listened to 0 to 8 s');
  expect(toolLine('search_examples', '3 examples for "acid bass"')).toBe('Looked up examples of "acid bass"');
  expect(toolLine('search_examples', '0 examples for "x"')).toBe('Looked up examples of "x"');
  expect(toolLine('something_new', 'did a thing')).toBe('something_new: did a thing');
});

test('limitFromStatus: a refused status, else a daily pause, else nothing', () => {
  expect(limitFromStatus(null)).toBeNull();
  expect(limitFromStatus({ ok: true, canUpgrade: true })).toBeNull();
  expect(limitFromStatus({ ok: false, code: 'pro_required', message: 'Used.', canUpgrade: true })).toEqual({ code: 'pro_required', message: 'Used.', canUpgrade: true });
  const paused = { code: 'taste_cap', message: 'Paused.', canUpgrade: true };
  expect(limitFromStatus({ ok: true, canUpgrade: true, paused })).toEqual(paused);
});

test('withdrawRefused: the empty reply and the message go, and the text comes back; a started reply stays', () => {
  const user = { kind: 'user' as const, text: 'more drums', selection: null };
  const empty = { kind: 'assistant' as const, text: '', tools: [] };
  expect(withdrawRefused([user, empty])).toEqual({ items: [], text: 'more drums' });
  expect(withdrawRefused([user])).toEqual({ items: [], text: 'more drums' });
  const started = { kind: 'assistant' as const, text: 'Sure,', tools: [] };
  expect(withdrawRefused([user, started])).toEqual({ items: [user, started], text: null });
});

test('a card goes above the reply being written, and comes back from chat.jsonl', () => {
  const card = { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', alt: 'What Shawarma heard' };
  const live = withCard([{ kind: 'user', text: 'is it muddy?', selection: null }, { kind: 'assistant', text: '', tools: [] }], card);
  expect(live.map((i) => i.kind)).toEqual(['user', 'card', 'assistant']);
  expect(withCard([], card)).toEqual([{ kind: 'card', ...card }]);
  const { items } = fromStoredChat([{ role: 'user', text: 'is it muddy?' }, { role: 'card', ...card }, { role: 'assistant', text: 'Yes.' }]);
  expect(items.map((i) => i.kind)).toEqual(['user', 'card', 'assistant']);
});

test('messages read mid-reply sit just above that reply, in order', () => {
  const items = [{ kind: 'user' as const, text: 'add a clap', selection: null }, { kind: 'assistant' as const, text: 'Work', tools: [] }];
  expect(withSteered(items, ['and slower', 'and darker']).map((i) => ('text' in i ? i.text : i.kind))).toEqual(['add a clap', 'and slower', 'and darker', 'Work']);
  expect(withSteered(items, [])).toBe(items);
});

// ---- "The feel" ----------------------------------------------------------------------

const feel = { tempo: '100 to 110 BPM, steady', groove: 'a kick on every beat', key: 'minor, a little dark', sounds: 'warm bass, bright plucks', mood: 'calm, but it moves' };

test('the feel card arrives above the reply being written, and comes back from the stored chat', () => {
  expect(withFeel([{ kind: 'user', text: 'like X', selection: null }, { kind: 'assistant', text: '', tools: [] }], feel))
    .toEqual([{ kind: 'user', text: 'like X', selection: null }, { kind: 'feel', feel }, { kind: 'assistant', text: '', tools: [] }]);
  // the change being written is already under the reply (the edit and the feel come in one step): the card still goes above the reply
  const live: Parameters<typeof withFeel>[0][number] = { kind: 'proposal', proposal: { id: 'p1', baseCode: 'a', code: 'b', summary: ['x'] }, live: true };
  expect(withFeel([{ kind: 'user', text: 'like X', selection: null }, { kind: 'assistant', text: '', tools: [] }, live], feel).map((x) => x.kind)).toEqual(['user', 'feel', 'assistant', 'proposal']);
  // an earlier turn's reply is left where it is
  expect(withFeel([{ kind: 'assistant', text: 'old', tools: [] }, { kind: 'user', text: 'like X', selection: null }], feel).map((x) => x.kind)).toEqual(['assistant', 'user', 'feel']);
  // once a reply: a second one replaces nothing and adds nothing
  const once = withFeel([{ kind: 'feel', feel }, { kind: 'assistant', text: '', tools: [] }], { ...feel, mood: 'bright' });
  expect(once.filter((x) => x.kind === 'feel')).toHaveLength(1);
  const { items } = fromStoredChat([{ role: 'user', text: 'like X' }, { role: 'card', feel } as never, { role: 'assistant', text: 'A steady groove.' }]);
  expect(items.map((x) => x.kind)).toEqual(['user', 'feel', 'assistant']);
  expect(items[1]).toEqual({ kind: 'feel', feel });
});

test('a stored card that is neither a picture nor five lines is skipped (an older page skips a feel the same way)', () => {
  const { items } = fromStoredChat([{ role: 'card', feel: { tempo: 'fast' } } as never, { role: 'card' } as never, { role: 'assistant', text: 'ok' }]);
  expect(items.map((x) => x.kind)).toEqual(['assistant']);
});

test('the feel that has buttons is the newest reply\'s: none once the person has asked for something else', () => {
  const a: Parameters<typeof liveFeelAt>[0][number] = { kind: 'assistant', text: 'x', tools: [] };
  const u: Parameters<typeof liveFeelAt>[0][number] = { kind: 'user', text: 'more bass', selection: null };
  expect(liveFeelAt([u, { kind: 'feel', feel }, a])).toBe(1);
  expect(liveFeelAt([u, { kind: 'feel', feel }, a, u, a])).toBe(-1);
  expect(liveFeelAt([u, a])).toBe(-1);
});
