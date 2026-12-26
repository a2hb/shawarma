import { expect, test } from 'vitest';
import { decisionPreface } from './decisions';

const user = (text: string) => ({ role: 'user', text });
const reply = { role: 'assistant', text: 'done' };
const proposal = (id: string, summary: string[], extra: object = {}) => ({ role: 'proposal', id, baseCode: 'a', code: 'b', summary, ...extra });
const decision = (proposalId: string, status: string, extra: object = {}) => ({ role: 'decision', proposalId, status, ...extra });

test('nothing to tell without proposals', () => {
  expect(decisionPreface([])).toBeNull();
  expect(decisionPreface([user('hi'), reply])).toBeNull();
});

test('a proposal left pending is reported as not applied', () => {
  const note = decisionPreface([user('x'), reply, proposal('p1', ['add a clap'])])!;
  expect(note).toMatch(/^NOTE:/);
  expect(note).toContain('"add a clap": not applied');
  expect(note).toMatch(/CURRENT CODE below is authoritative/);
});

test('accepted, partly accepted, rejected with a reason', () => {
  expect(decisionPreface([user('x'), reply, proposal('p1', ['a']), decision('p1', 'accepted', { accepted: 2, total: 2 })])).toContain('"a": accepted.');
  expect(decisionPreface([user('x'), reply, proposal('p1', ['a']), decision('p1', 'accepted', { accepted: 1, total: 3 })])).toContain('1 of 3 changes applied');
  const rej = decisionPreface([user('x'), reply, proposal('p1', ['a']), decision('p1', 'rejected', { reason: 'too busy' })])!;
  expect(rej).toContain('rejected; none of it was applied. Reason: too busy');
});

test('the newest decision wins, and a partial proposal says so', () => {
  const note = decisionPreface([user('x'), proposal('p1', ['a'], { partial: true }), decision('p1', 'rejected'), decision('p1', 'accepted', { accepted: 1, total: 1 })])!;
  expect(note).toContain('(the partial one from the stopped turn): accepted');
  expect(note).not.toContain('rejected');
});

test('a revert of an older proposal since the last request is reported once', () => {
  const chat = [
    user('first'), proposal('p1', ['old change']), decision('p1', 'accepted', { accepted: 1, total: 1 }),
    user('second'), reply, decision('p1', 'reverted'),
  ];
  const note = decisionPreface(chat)!;
  expect(note).toContain('"old change": the user accepted it earlier and has now reverted it');
  // already told before the last request: an older decision is not repeated
  expect(decisionPreface([...chat, user('third'), reply])).toBeNull();
});

test('proposals stored before ids existed are matched by position', () => {
  const chat = [user('x'), { role: 'proposal', baseCode: 'a', code: 'b', summary: ['legacy'] }];
  expect(decisionPreface([...chat, decision('legacy-1', 'rejected')])).toContain('"legacy": rejected');
});
