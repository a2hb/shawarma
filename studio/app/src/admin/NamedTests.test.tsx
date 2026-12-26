// Free Pro's Offers tab: words and states (server-rendered markup, no browser): the pass lines, the member rows, the
// waiting addresses, and the end date the form sends.
import type { AnchorHTMLAttributes } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { TestMember, TestReport } from './adminApi';
import { PAGE_NAMES, parseAdminPath, redirectFor } from './adminRoute';
import { ADD_RESULT, addResult, aiToday, backCell, poolWarning, endOfLocalDay, parsePeople, passLine, TestView, week2Cell } from './NamedTests';

const member = (o: Partial<TestMember> = {}): TestMember => ({
  userId: '11111111-1111-4111-8111-111111111111', email: 'gm1@example.com', joinedAt: '2026-11-16T09:00:00.000Z',
  week1: true, week2: false, week2Done: false, sawAsk: false, keepPro: false, paid: false, backToFree: null, ...o,
});
const report = (members: TestMember[], o: Partial<TestReport> = {}): TestReport => ({
  id: 't1', name: 'Game night offer', days: 14, startsAt: '2026-11-16T09:00:00.000Z', endsAt: '2026-11-30T20:59:59.999Z', ended: false, members, invites: [],
  totals: {
    members: members.length, week1: members.filter((m) => m.week1).length, week2: members.filter((m) => m.week2).length, week2Done: members.filter((m) => m.week2Done).length,
    sawAsk: members.filter((m) => m.sawAsk).length, keepPro: members.filter((m) => m.keepPro).length, paid: members.filter((m) => m.paid).length,
    backToFree: members.filter((m) => m.backToFree).length, week2Need: Math.ceil(members.length * 0.4), paidNeed: Math.ceil(members.length * 0.2), removed: 0,
  }, ...o,
});
const Link = ({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={to} {...rest} />;

test('the page: "Free Pro" at /admin/free-pro; the old /admin/tests (with an offer\'s id) goes there', () => {
  expect(PAGE_NAMES['free-pro']).toBe('Free Pro');
  expect(parseAdminPath('/admin/free-pro')).toEqual({ page: 'free-pro', userId: null });
  expect(redirectFor('/admin/tests', '?id=t1')).toBe('/admin/free-pro?id=t1');
});

test('the goal lines: the count, the goal, and whether it is reached', () => {
  expect(passLine(4, 4, 10)).toEqual({ main: '4 of 10', pass: true, sub: 'goal: 4 of 10' });
  expect(passLine(3, 4, 10)).toEqual({ main: '3 of 10', pass: false, sub: 'goal: 4 of 10' });
  expect(passLine(2, 2, 10).pass).toBe(true);
  expect(passLine(0, 0, 0)).toEqual({ main: '-', pass: false, sub: 'no members yet' });
});

test('the cells: week 2 is "open" until the days are over; back to Free says how', () => {
  expect(week2Cell({ week2: true, week2Done: false })).toBe('yes');
  expect(week2Cell({ week2: false, week2Done: false })).toBe('open');
  expect(week2Cell({ week2: false, week2Done: true })).toBe('no');
  expect(backCell({ backToFree: 'tapped' })).toBe('yes, by choice');
  expect(backCell({ backToFree: 'ended' })).toBe('yes, the offer ended');
  expect(backCell({ backToFree: null })).toBe('no');
});

test('the form: the end of the owner\'s own day, the days on; people split by commas, spaces and lines, no doubles', () => {
  const end = endOfLocalDay(new Date(2026, 10, 16, 9, 0, 0), 14);
  expect([end.getFullYear(), end.getMonth(), end.getDate(), end.getHours(), end.getMinutes(), end.getSeconds()]).toEqual([2026, 10, 30, 23, 59, 59]);
  // across a month's end
  expect(endOfLocalDay(new Date(2026, 10, 25, 23, 30, 0), 14).getDate()).toBe(9);
  expect(parsePeople(' a@example.com, b@example.com\nb@example.com;c@example.com  ')).toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
  expect(parsePeople('  ')).toEqual([]);
  expect(Object.keys(ADD_RESULT)).toHaveLength(9);
});

test('a test: the totals against the pass numbers, one row per member, the waiting addresses; no chat text', () => {
  const members = [
    member({ week2: true, week2Done: true, sawAsk: true, keepPro: true, paid: true }),
    member({ userId: '22222222-2222-4222-8222-222222222222', email: 'gm2@example.com', week2Done: true, sawAsk: true, backToFree: 'tapped' }),
    member({ userId: '33333333-3333-4333-8333-333333333333', email: 'gm3@example.com', week1: false }),
  ];
  const html = renderToStaticMarkup(<TestView r={report(members, { invites: ['later@example.com'] })} Link={Link} onRemove={() => {}} onRemoveInvite={() => {}} />);
  expect(html).toContain('<strong class="adm-stat-value">1 of 3</strong>');
  expect(html).toContain('goal: 2 of 3 · 1 still open');   // week 2: needs 2 of 3 (4 of 10, rounded up)
  expect(html).toContain('goal: 1 of 3 · reached');         // pay: needs 1 of 3
  expect(html).toContain('href="/admin/users/22222222-2222-4222-8222-222222222222"');
  expect(html).toContain('yes, by choice');
  expect(html).toContain('>open<');
  expect(html).toContain('later@example.com');
  expect(html).toContain('joins the offer at the first sign-in');
  expect(html.match(/>Remove</g)).toHaveLength(3);
  expect(html).not.toMatch(/song/i);
  // read-only: no buttons
  const plain = renderToStaticMarkup(<TestView r={report([], { ended: true })} Link={Link} />);
  expect(plain).toContain('Nobody is in this offer yet.');
  expect(plain).not.toContain('<button');
});

test('a test\'s own AI money: today\'s spend of its members and the day\'s amount; the day\'s budget for everyone not paying is said when it stops the test first', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/&#x27;/g, '\'').replace(/\|+/g, '|');
  const view = (ai: TestReport['ai']) => text(renderToStaticMarkup(<TestView r={report([member()], { ai })} Link={Link} />));
  // room in both: the amount, and no note
  expect(aiToday({ todayUsd: 1.2, capUsd: 10, backstop: { budgetUsd: 30, spentUsd: 3 } })).toEqual({ main: '$1.20', sub: 'of $10.00 a day for this offer’s members together', note: null });
  expect(view({ todayUsd: 1.2, capUsd: 10, backstop: { budgetUsd: 30, spentUsd: 3 } })).toContain('|AI spend today|$1.20|of $10.00 a day for this offer’s members together|');
  // the test's own amount is spent
  expect(aiToday({ todayUsd: 10.02, capUsd: 10, backstop: { budgetUsd: 30, spentUsd: 12 } }).sub).toBe('of $10.00 a day for this offer’s members together · spent: their chat is paused until midnight UTC');
  // the seeded $5 for everyone not paying is smaller than the test's $10: the tab says what stops the test, and where to add money
  const small = view({ todayUsd: 1.5, capUsd: 10, backstop: { budgetUsd: 5, spentUsd: 3.25 } });
  expect(small).toContain('The day’s budget for everyone not paying is $5.00, and $3.25 of it is used today (Free, trials and visitors, with the offers). It stops this offer’s members after $1.75 more, before the offer’s own $10.00. To give the offer its full amount, add extra money for its days in AI spending.');
  expect(renderToStaticMarkup(<TestView r={report([member()], { ai: { todayUsd: 1.5, capUsd: 10, backstop: { budgetUsd: 5, spentUsd: 3.25 } } })} Link={Link} />)).toContain('href="/admin/ai-spending"');
  const stopped = aiToday({ todayUsd: 4, capUsd: 10, backstop: { budgetUsd: 5, spentUsd: 5.1 } });
  expect(stopped.sub).toContain('paused until midnight UTC by the day’s budget for everyone not paying');
  expect(stopped.note).toContain('It stops this offer’s members now, before the offer’s own $10.00.');
  // a server from before this: the tab as it was, with no such tile
  expect(view(undefined)).not.toContain('AI spend today');
});

test('review 12: before a test starts, a plain warning when the day\'s budget for everyone not paying is lower than a test\'s own pool, with the two numbers', () => {
  expect(poolWarning({ capUsd: 10, budgetUsd: 5 })).toBe('The day’s budget for everyone not paying is $5.00. An offer’s own budget is $10.00 a day. The lower one wins: an offer’s members would be stopped at $5.00 a day or less (Free, trials and visitors use the same budget). Before you start an offer, add extra money for its days in AI spending.');
  // equal or higher: nothing to warn about; a server from before this: no line
  expect(poolWarning({ capUsd: 10, budgetUsd: 10 })).toBeNull();
  expect(poolWarning({ capUsd: 10, budgetUsd: 25 })).toBeNull();
  expect(poolWarning(undefined)).toBeNull();
});

test('an offer that gives Studio: the report says the plan in its numbers and its last-day words; Pro offers read as before', () => {
  const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/&#x27;/g, '\'').replace(/\|+/g, '|');
  const studio = text(renderToStaticMarkup(<TestView r={report([member({ keepPro: true, sawAsk: true, paid: true })], { plan: 'studio' })} Link={Link} />));
  expect(studio).toContain('Gives|Studio');
  expect(studio).toContain('Paid for Studio');
  expect(studio).toContain('1 tapped Keep Studio');
  expect(studio).not.toMatch(/Keep Pro|Paid for Pro/);
  const pro = text(renderToStaticMarkup(<TestView r={report([], { plan: 'pro' })} Link={Link} />));
  expect(pro).toContain('Gives|Pro');
  expect(pro).toContain('Paid for Pro');
  expect(addResult('added', 'studio')).toBe('added: Studio until the end date');
  expect(addResult('added', undefined)).toBe('added: Pro until the end date');
  // a server before the plan: Pro
  expect(text(renderToStaticMarkup(<TestView r={report([])} Link={Link} />))).toContain('Paid for Pro');
});
