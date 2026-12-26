import { expect, test } from 'vitest';
import { runOnce } from '../jobs/queue';
import { useKit } from '../testkit';
import { FakeEmbedder } from './embedder';
import { forgetDecisions, learnedPreface, learningEnabled, rememberedDecisions, setLearning } from './learning';
import { queueProposalIndex, searchFor, searchJobHandlers } from './wire';

const kit = useKit();

/** One song with two proposals answered in its chat: a shaker (accepted) and a gated reverb (rejected). */
async function decided(k: ReturnType<typeof kit>, embedder = new FakeEmbedder()) {
  const { db, store, owner } = k;
  await store.create(owner.id, 'Night bus', 's("bd*4")');
  await store.appendChat(owner.id, 'night-bus', { role: 'user', text: 'add a quorbly shaker' });
  await store.appendChat(owner.id, 'night-bus', { role: 'proposal', id: 'p-1', baseCode: 's("bd*4")\n', code: 's("bd*4")\ns("~ shaker")\n', summary: ['quorbly shaker on the offbeat'] });
  await store.appendChat(owner.id, 'night-bus', { role: 'user', text: 'make the snare huge with gated reverb' });
  await store.appendChat(owner.id, 'night-bus', { role: 'proposal', id: 'p-2', baseCode: 's("bd*4")\n', code: 's("bd*4")\ns("~ sd").room(0.9)\n', summary: ['gated reverb on the snare'] });
  // as the routes do: the decision goes into the chat, then its indexing is queued
  await store.appendChat(owner.id, 'night-bus', { role: 'decision', proposalId: 'p-1', status: 'accepted' });
  await store.appendChat(owner.id, 'night-bus', { role: 'decision', proposalId: 'p-2', status: 'rejected', reason: 'too much reverb, I like it dry' });
  await queueProposalIndex(db, store, owner.id, 'night-bus', 'p-1', { outcome: 'accepted' });
  await queueProposalIndex(db, store, owner.id, 'night-bus', 'p-2', { outcome: 'rejected', reason: 'too much reverb, I like it dry' });
  while (await runOnce(db, searchJobHandlers(db, embedder))) { /* drain */ }
  return embedder;
}

test('rejected and accepted decisions are remembered with their outcome and reason', async () => {
  const k = kit();
  const embedder = await decided(k);
  expect(await rememberedDecisions(k.db, k.owner.id)).toBe(2);
  const [hit] = await searchFor(k.db, { embedder, reference: async () => [] }, k.owner.id)({ query: 'gated reverb snare', kinds: ['edit'], limit: 1 });
  expect(hit.title).toBe('Rejected edit in Night bus: make the snare huge with gated reverb');
  expect(hit.source).toBe('an edit the user rejected in "Night bus" (their reason: too much reverb, I like it dry)');
  expect(hit.content).toContain('Outcome: rejected\nReason: too much reverb, I like it dry');
});

test('the closest past decisions, from any song, are told to the model before a similar request', async () => {
  const k = kit();
  const embedder = await decided(k);
  const note = await learnedPreface(k.db, embedder, k.owner.id, 'gated reverb on the snare please');
  expect(note).toMatch(/^NOTE: How this user decided on similar requests before/);
  expect(note).toContain('- Rejected (in Night bus): asked "make the snare huge with gated reverb"; you changed: gated reverb on the snare; their reason: too much reverb, I like it dry');
  expect(await learnedPreface(k.db, embedder, k.owner.id, '   ')).toBeNull();
});

test('learning off: nothing new is remembered, nothing is told, and search leaves past decisions out', async () => {
  const k = kit();
  const embedder = await decided(k);
  await setLearning(k.db, k.owner.id, false);
  expect(await learningEnabled(k.db, k.owner.id)).toBe(false);
  expect(await learnedPreface(k.db, embedder, k.owner.id, 'gated reverb snare')).toBeNull();
  const search = searchFor(k.db, { embedder, reference: async () => [] }, k.owner.id, { decisions: false });
  expect(await search({ query: 'gated reverb snare', kinds: ['edit'] })).toEqual([]);
  await k.store.appendChat(k.owner.id, 'night-bus', { role: 'proposal', id: 'p-3', baseCode: 'a\n', code: 'b\n', summary: [] });
  await queueProposalIndex(k.db, k.store, k.owner.id, 'night-bus', 'p-3', { outcome: 'accepted' });
  expect((await k.db.query(`select count(*)::int as n from jobs where done_at is null`)).rows[0].n).toBe(0);
});

test('a reverted change replaces its accepted record; forgetting deletes every decision but not the songs', async () => {
  const k = kit();
  const embedder = await decided(k);
  await k.store.appendChat(k.owner.id, 'night-bus', { role: 'decision', proposalId: 'p-1', status: 'reverted', reason: 'busy' });
  await queueProposalIndex(k.db, k.store, k.owner.id, 'night-bus', 'p-1', { outcome: 'reverted', reason: 'busy' });
  while (await runOnce(k.db, searchJobHandlers(k.db, embedder))) { /* drain */ }
  const rows = (await k.db.query(`select title from search_chunks where source_ref like 'proposal:p-1%'`)).rows;
  expect(rows.map((r) => r.title)).toEqual(['Reverted edit in Night bus: add a quorbly shaker']);
  expect(await forgetDecisions(k.db, k.owner.id)).toBe(2);
  expect(await rememberedDecisions(k.db, k.owner.id)).toBe(0);
});

test("another person's decisions are never told", async () => {
  const k = kit();
  const embedder = await decided(k);
  const other = (await k.db.query<{ id: string }>(`insert into users (email) values ('other@example.com') returning id`)).rows[0].id;
  expect(await learnedPreface(k.db, embedder, other, 'gated reverb snare')).toBeNull();
});
