import { expect, test } from 'vitest';
import { fakeClient } from './fake';
import { chooseModel, ESCALATE_FOLLOW_UPS, lastChangeUndone, lastRequests, routeRequest, ROUTER_MODEL, ROUTER_SYSTEM, stickyLeft, TIER_MODELS, type RouteSignals } from './router';
import { MODEL } from '../config';

const base: RouteSignals = { tier: 'normal', unhappy: false, undone: false, repeat: false, stickyLeft: 0, deep: false, alwaysBest: false };

test('each size goes to its model; Opus for deep, always-best, a move up, and a failed router', () => {
  expect(chooseModel({ ...base, tier: 'small' })).toEqual({ model: 'claude-haiku-5-5', effort: 'low', reason: 'tier:small', escalated: false });
  expect(chooseModel(base)).toEqual({ model: 'claude-sonnet-5-5', effort: 'low', reason: 'tier:normal', escalated: false });
  expect(chooseModel({ ...base, tier: 'big' })).toEqual({ model: MODEL, effort: 'medium', reason: 'tier:big', escalated: false });
  expect(chooseModel({ ...base, tier: 'small', deep: true })).toMatchObject({ model: MODEL, effort: 'high', reason: 'deep' });
  expect(chooseModel({ ...base, tier: 'small', alwaysBest: true })).toMatchObject({ model: MODEL, reason: 'always_best' });
  expect(chooseModel({ ...base, tier: null })).toMatchObject({ model: MODEL, reason: 'router_failed' });
  for (const [k, reason] of [['undone', 'escalate:undone'], ['unhappy', 'escalate:unhappy'], ['repeat', 'escalate:repeat']] as const)
    expect(chooseModel({ ...base, tier: 'small', [k]: true })).toEqual({ model: MODEL, effort: 'medium', reason, escalated: true });
  expect(chooseModel({ ...base, tier: 'small', stickyLeft: 1 })).toEqual({ model: MODEL, effort: 'medium', reason: 'escalate:sticky', escalated: false });
  expect(TIER_MODELS.big.model).toBe(MODEL);
});

test('a move up keeps the next requests on Opus, within the hour', () => {
  const now = new Date('2026-10-21T12:00:00Z');
  const at = (min: number) => new Date(now.getTime() - min * 60_000);
  expect(stickyLeft([], now)).toBe(0);
  expect(stickyLeft([{ reason: 'escalate:unhappy', created_at: at(1) }], now)).toBe(ESCALATE_FOLLOW_UPS);
  expect(stickyLeft([{ reason: 'escalate:sticky', created_at: at(1) }, { reason: 'escalate:repeat', created_at: at(2) }], now)).toBe(ESCALATE_FOLLOW_UPS - 1);
  expect(stickyLeft([{ reason: 'escalate:sticky', created_at: at(1) }, { reason: 'escalate:sticky', created_at: at(2) }, { reason: 'escalate:undone', created_at: at(3) }], now)).toBe(0);
  expect(stickyLeft([{ reason: 'tier:small', created_at: at(1) }], now)).toBe(0);
  expect(stickyLeft([{ reason: 'escalate:unhappy', created_at: at(61) }], now)).toBe(0);
});

test('the last change undone: a rejection or revert since the last request; the newest decision wins', () => {
  const user = { role: 'user', text: 'add a bass' };
  const prop = { role: 'proposal', id: 'p1' };
  expect(lastChangeUndone([])).toBe(false);
  expect(lastChangeUndone([user, prop])).toBe(false);
  expect(lastChangeUndone([user, prop, { role: 'decision', proposalId: 'p1', status: 'rejected' }])).toBe(true);
  expect(lastChangeUndone([user, prop, { role: 'decision', proposalId: 'p1', status: 'accepted' }])).toBe(false);
  expect(lastChangeUndone([user, prop, { role: 'decision', proposalId: 'p1', status: 'accepted' }, { role: 'decision', proposalId: 'p1', status: 'reverted' }])).toBe(true);
  expect(lastChangeUndone([user, prop, { role: 'decision', proposalId: 'p1', status: 'rejected' }, { role: 'decision', proposalId: 'p1', status: 'accepted' }])).toBe(false);
  // an older turn's rejection was told already
  expect(lastChangeUndone([user, prop, { role: 'decision', proposalId: 'p1', status: 'rejected' }, { role: 'user', text: 'again' }])).toBe(false);
});

test('the last two requests, newest first', () => {
  expect(lastRequests([{ role: 'user', text: 'a' }, { role: 'assistant', text: 'x' }, { role: 'user', text: 'b' }, { role: 'user', text: 'c' }])).toEqual(['c', 'b']);
});

test('the router call: Haiku, cached prompt, the answer read from its tool; any failure gives no tier', async () => {
  const c = fakeClient([{ tools: [{ name: 'route', input: { tier: 'big', unhappy: true } }] }]);
  const r = await routeRequest(c, 'turn this into a full song');
  expect(r).toMatchObject({ tier: 'big', unhappy: true });
  expect(c.calls[0]).toMatchObject({ model: ROUTER_MODEL, system: [{ cache_control: { type: 'ephemeral' } }] });
  expect(c.calls[0].messages[0].content).toContain('turn this into a full song');

  expect(await routeRequest(fakeClient([{ tools: [{ name: 'route', input: { tier: 'huge' } }] }]), 'x')).toMatchObject({ tier: null, unhappy: false });
  expect(await routeRequest(fakeClient([{ text: 'small' }]), 'x')).toMatchObject({ tier: null });
  expect(await routeRequest(fakeClient([{ fail: 'error' }]), 'x')).toMatchObject({ tier: null, usage: null });
  const hung = await routeRequest(fakeClient([{ fail: 'hang' }]), 'x', { timeoutMs: 50 });
  expect(hung.tier).toBeNull();
});

test('the router also tags why the person seems unhappy; anything else is no tag', async () => {
  const tagged = await routeRequest(fakeClient([{ tools: [{ name: 'route', input: { tier: 'small', unhappy: true, issue: 'wrong_result' } }] }]), 'no, that is wrong');
  expect(tagged).toMatchObject({ unhappy: true, issue: 'wrong_result' });
  expect(await routeRequest(fakeClient([{ tools: [{ name: 'route', input: { tier: 'small', unhappy: true, issue: 'nonsense' } }] }]), 'x')).toMatchObject({ issue: null });
  // a tag without unhappy means nothing
  expect(await routeRequest(fakeClient([{ tools: [{ name: 'route', input: { tier: 'small', unhappy: false, issue: 'angry' } }] }]), 'x')).toMatchObject({ issue: null });
  expect(ROUTER_SYSTEM).toMatch(/wrong_result/);
});


test('pinned per chat: a later request never drops below the chat\'s model, so the prompt cache stays warm (fix 5)', () => {
  const SONNET = TIER_MODELS.normal.model, HAIKU = TIER_MODELS.small.model;
  // a small request in a chat that is on Sonnet stays on Sonnet
  expect(chooseModel({ ...base, tier: 'small', pinned: SONNET })).toEqual({ model: SONNET, effort: 'low', reason: 'pinned', escalated: false });
  // a chat on Opus stays on Opus: no drop back to a smaller tier
  expect(chooseModel({ ...base, tier: 'small', pinned: MODEL })).toEqual({ model: MODEL, effort: 'medium', reason: 'pinned', escalated: false });
  expect(chooseModel({ ...base, tier: 'normal', pinned: MODEL })).toMatchObject({ model: MODEL, reason: 'pinned' });
  // moving up is allowed (a bigger request needs the bigger model), and so is escalation
  expect(chooseModel({ ...base, tier: 'normal', pinned: HAIKU })).toMatchObject({ model: SONNET, reason: 'tier:normal' });
  expect(chooseModel({ ...base, tier: 'small', unhappy: true, pinned: SONNET })).toMatchObject({ model: MODEL, reason: 'escalate:unhappy', escalated: true });
  // the same model is just its tier (nothing to pin)
  expect(chooseModel({ ...base, tier: 'normal', pinned: SONNET })).toMatchObject({ model: SONNET, reason: 'tier:normal' });
  // an unknown pinned model (an old name) is ignored
  expect(chooseModel({ ...base, tier: 'small', pinned: 'claude-old-1' })).toMatchObject({ model: HAIKU, reason: 'tier:small' });
});

test('the pinned model: the latest routed model in this project within the window, else none', async () => {
  const { pinnedModel } = await import('./router');
  const now = new Date('2026-10-21T12:00:00Z');
  const at = (min: number) => new Date(now.getTime() - min * 60_000);
  expect(pinnedModel([], now)).toBeNull();
  expect(pinnedModel([{ model: 'claude-sonnet-5-5', created_at: at(5) }, { model: MODEL, created_at: at(9) }], now)).toBe('claude-sonnet-5-5');
  expect(pinnedModel([{ model: 'claude-sonnet-5-5', created_at: at(61) }], now)).toBeNull();
  // Think deeper and "Always use the best model" set no pin
  expect(pinnedModel([{ model: MODEL, reason: 'deep', created_at: at(1) }, { model: 'claude-haiku-5-5', reason: 'tier:small', created_at: at(2) }], now)).toBe('claude-haiku-5-5');
  expect(pinnedModel([{ model: MODEL, reason: 'always_best', created_at: at(1) }], now)).toBeNull();
});

test('the router says what the request changes: its scope and the parts it names, from the code\'s parts (fix 5)', async () => {
  const c = fakeClient([{ tools: [{ name: 'route', input: { tier: 'small', unhappy: true, issue: 'angry', scope: 'one_part', parts: ['oud', 'made_up'] } }] }]);
  const r = await routeRequest(c, 'slower oud', { parts: ['intro', 'oud', 'kick'] });
  expect(r).toMatchObject({ scope: 'one_part', parts: ['oud'] });
  expect(c.calls[0].messages[0].content).toMatch(/Parts in the code: intro, oud, kick/);
  expect(c.calls[0].tools[0].input_schema.properties.scope.enum).toEqual(['one_part', 'several_parts', 'whole_track', 'none']);
  // no scope, or an odd one: none known
  expect(await routeRequest(fakeClient([{ tools: [{ name: 'route', input: { tier: 'small', unhappy: false, scope: 'galaxy' } }] }]), 'x')).toMatchObject({ scope: null, parts: [] });
  expect(await routeRequest(fakeClient([{ fail: 'error' }]), 'x')).toMatchObject({ scope: null, parts: [] });
  expect(ROUTER_SYSTEM).toMatch(/one_part/);
});
