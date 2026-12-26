import { expect, test } from 'vitest';
import {
  DEFAULT_FILTERS, filtersFromSearch, filtersToSearch, groupOf, GROUPS, isAdminPath, OLD_PAGES, PAGE_NAMES, PAGES, parseAdminPath, redirectFor, userHref, usersHref, withFilter, withSort,
} from './adminRoute';

test('addresses: a page per path, a user page under users, anything else is not a view', () => {
  expect(parseAdminPath('/admin/overview')).toEqual({ page: 'overview', userId: null });
  expect(parseAdminPath('/admin/users')).toEqual({ page: 'users', userId: null });
  expect(parseAdminPath('/admin/ai-spending')).toEqual({ page: 'ai-spending', userId: null });
  expect(parseAdminPath('/admin/free-pro/')).toEqual({ page: 'free-pro', userId: null });
  expect(parseAdminPath('/admin/users/abc-1')).toEqual({ page: 'users', userId: 'abc-1' });
  for (const p of ['/admin', '/admin/', '/admin/nope', '/admin/funnel/x', '/admin/users/a/b', '/admin/week2']) expect(parseAdminPath(p), p).toBeNull();
  expect(isAdminPath('/admin')).toBe(true);
  expect(isAdminPath('/admin/users/x')).toBe(true);
  expect(isAdminPath('/administrator')).toBe(false);
});

test('the sidebar: Overview and Activity on top, then six groups, every page once, in the order of PAGES', () => {
  expect(GROUPS.map((g) => g.label)).toEqual([null, 'Users', 'Subscriptions', 'Growth', 'Content', 'Reports', 'System']);
  expect(GROUPS.flatMap((g) => g.pages)).toEqual([...PAGES]);
  expect(GROUPS.map((g) => g.pages.map((p) => PAGE_NAMES[p]))).toEqual([
    ['Overview', 'Activity'], ['Users', 'Free Pro'], ['Subscriptions', 'Revenue', 'Payments'], ['Retention', 'Funnel', 'Emails and push'],
    ['Shared tracks'], ['AI spending', 'Issues', 'Unmet requests'], ['Automations', 'Audit log', 'Settings'],
  ]);
  expect(groupOf('retention')).toBe('Growth');
  expect(groupOf('activity')).toBeNull();
});

test('old addresses go to their new page with the query kept; /admin and unknown ones to the Overview; a view stays', () => {
  const moves: [string, string][] = [
    ['/admin/week2', '/admin/retention'], ['/admin/tests', '/admin/free-pro'], ['/admin/daily', '/admin/activity'], ['/admin/approvals', '/admin/activity'], ['/admin/todo', '/admin/activity'], ['/admin/machines', '/admin/automations'],
    ['/admin/money', '/admin/ai-spending'], ['/admin/spend', '/admin/ai-spending'], ['/admin/inbox', '/admin/activity'], ['/admin/songs', '/admin/shared-tracks'],
  ];
  for (const [from, to] of moves) expect(redirectFor(from), from).toBe(to);
  expect(redirectFor('/admin/tests', '?id=abc')).toBe('/admin/free-pro?id=abc');
  expect(redirectFor('/admin')).toBe('/admin/overview');
  expect(redirectFor('/admin/')).toBe('/admin/overview');
  expect(redirectFor('/admin/nope')).toBe('/admin/overview');
  expect(redirectFor('/admin/users/u-1')).toBeNull();
  expect(redirectFor('/admin/activity')).toBeNull();
  // every move lands on a page that exists
  for (const page of Object.values(OLD_PAGES)) expect(PAGES).toContain(page);
});

test('filters round-trip through the query, defaults left out, unknown values dropped', () => {
  expect(filtersFromSearch('')).toEqual(DEFAULT_FILTERS);
  expect(filtersToSearch(DEFAULT_FILTERS)).toBe('');
  const f = filtersFromSearch('?plan=trial&source=tiktok&signed=30&activity=near&q=%20al%20&sort=ai_all&dir=asc&page=3');
  expect(f).toEqual({ q: ' al ', plan: 'trial', signed: '30', source: 'tiktok', activity: 'near', sort: 'ai_all', dir: 'asc', page: 3 });
  expect(filtersToSearch(f)).toBe('?q=al&plan=trial&signed=30&source=tiktok&activity=near&sort=ai_all&dir=asc&page=3');
  expect(filtersFromSearch('?plan=gold&signed=12&activity=x&sort=height&page=-1')).toEqual(DEFAULT_FILTERS);
});

test('a filter change goes back to page 1; a column click flips its order or starts largest first', () => {
  const f = { ...DEFAULT_FILTERS, page: 4 };
  expect(withFilter(f, { plan: 'pro' })).toMatchObject({ plan: 'pro', page: 1 });
  expect(withSort(f, 'storage')).toMatchObject({ sort: 'storage', dir: 'desc', page: 1 });
  expect(withSort({ ...f, sort: 'storage', dir: 'desc' }, 'storage')).toMatchObject({ dir: 'asc' });
  expect(withSort({ ...f, sort: 'storage', dir: 'asc' }, 'storage')).toMatchObject({ dir: 'desc' });
});

test('a user page carries the list query, and its back link returns to it', () => {
  const f = filtersFromSearch('?plan=pro&source=direct');
  expect(userHref('u-1', f)).toBe('/admin/users/u-1?plan=pro&source=direct');
  expect(usersHref(f)).toBe('/admin/users?plan=pro&source=direct');
});

test('history lines in words', async () => {
  const { historyText } = await import('./adminApi');
  expect(historyText({ at: '', type: 'funnel', what: 'signup', detail: { source: 'tiktok' } })).toBe('Signed up through tiktok');
  expect(historyText({ at: '', type: 'funnel', what: 'trial_converted', detail: {} })).toBe('Paid after the trial');
  expect(historyText({ at: '', type: 'topup', what: '10', detail: { priceUsd: 10, refunded: true } })).toBe('Bought a $10 top-up (refunded)');
  expect(historyText({ at: '', type: 'admin', what: 'comp_pro', detail: { until: '2026-12-31T23:59:59.999Z', by: 'boss@example.com' } })).toBe('Comped Pro until 2026-12-31, by boss@example.com');
  expect(historyText({ at: '', type: 'admin', what: 'reset_allowance', detail: { spentBeforeUsd: 4.12, by: 'b@x' } })).toBe('Reset the allowance ($4.12 used before), by b@x');
  expect(historyText({ at: '', type: 'suspended', what: 'suspended', detail: { reason: 'spam' } })).toBe('Suspended: spam');
});
