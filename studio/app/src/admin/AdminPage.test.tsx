// The admin view's pieces as they render (server-rendered markup, no browser): the filter chips.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ChipGroup } from './AdminPage';
import { PLAN_CHIPS } from './adminRoute';

test('a chip group: labelled, "All" first, each chip a link with its count, the chosen one marked', () => {
  const html = renderToStaticMarkup(
    <ChipGroup label="Plan" chips={PLAN_CHIPS} value="trial" counts={{ all: 9, free: 5, trial: 2, pro: 1, comp: 1, past_due: 0, cancelling: 0 }}
      href={(v) => `/admin/users${v ? `?plan=${v}` : ''}`} />,
  );
  expect(html).toContain('role="group" aria-label="Plan"');
  const chips = [...html.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)<span class="admin-chip-n">(\d+)<\/span><\/a>/g)].map((m) => [m[1], m[2], m[3]]);
  expect(chips).toEqual([
    ['/admin/users', 'All', '9'], ['/admin/users?plan=free', 'Free', '5'], ['/admin/users?plan=trial', 'Trial', '2'], ['/admin/users?plan=pro', 'Pro', '1'],
    ['/admin/users?plan=comp', 'Comp', '1'], ['/admin/users?plan=past_due', 'Past due', '0'], ['/admin/users?plan=cancelling', 'Cancelling', '0'],
  ]);
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  expect(html).toMatch(/class="admin-chip on" aria-current="true">Trial/);
});

test('before the counts arrive the chips show no numbers', () => {
  const html = renderToStaticMarkup(<ChipGroup label="Source" chips={[['direct', 'Direct']]} value={null} counts={undefined} href={() => '/x'} />);
  expect(html).not.toContain('admin-chip-n');
  expect(html).toMatch(/class="admin-chip on" aria-current="true">All</);
});
