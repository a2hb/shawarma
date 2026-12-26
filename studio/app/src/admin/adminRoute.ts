// The admin view's addresses: one page per path (/admin/overview, /admin/activity, /admin/users ... /admin/settings), in the
// sidebar's groups; a user's page at /admin/users/<id>; the Users page's filters, sort and page in the query
// (?plan=trial&source=tiktok&sort=ai_all), so every view is bookmarkable and the back button works. The user page keeps
// the list's query, which is how its back link returns to the same filtered list. The old tab addresses (/admin/week2,
// /admin/inbox ...) and /admin itself go to their new page, the query kept.

export const PAGES = [
  'overview', 'activity',
  'users', 'free-pro',
  'subscriptions', 'revenue', 'payments',
  'retention', 'funnel', 'emails',
  'shared-tracks',
  'ai-spending', 'issues', 'unmet',
  'automations', 'audit-log', 'settings',
] as const;
export type Page = typeof PAGES[number];

export const PAGE_NAMES: Record<Page, string> = {
  overview: 'Overview', activity: 'Activity',
  users: 'Users', 'free-pro': 'Free Pro',
  subscriptions: 'Subscriptions', revenue: 'Revenue', payments: 'Payments',
  retention: 'Retention', funnel: 'Funnel', emails: 'Emails and push',
  'shared-tracks': 'Shared tracks',
  'ai-spending': 'AI spending', issues: 'Issues', unmet: 'Unmet requests',
  automations: 'Automations', 'audit-log': 'Audit log', settings: 'Settings',
};

/** The sidebar: two pages on top, then the groups, in this order. */
export const GROUPS: readonly { label: string | null; pages: readonly Page[] }[] = [
  { label: null, pages: ['overview', 'activity'] },
  { label: 'Users', pages: ['users', 'free-pro'] },
  { label: 'Subscriptions', pages: ['subscriptions', 'revenue', 'payments'] },
  { label: 'Growth', pages: ['retention', 'funnel', 'emails'] },
  { label: 'Content', pages: ['shared-tracks'] },
  { label: 'Reports', pages: ['ai-spending', 'issues', 'unmet'] },
  { label: 'System', pages: ['automations', 'audit-log', 'settings'] },
];

/** The group a page sits in (the breadcrumb's first part), or null for the two on top. */
export const groupOf = (page: Page): string | null => GROUPS.find((g) => g.pages.includes(page))?.label ?? null;

/** Pages the admin had before, and where each went. */
export const OLD_PAGES: Readonly<Record<string, Page>> = {
  inbox: 'activity', todo: 'activity', approvals: 'activity', week2: 'retention', tests: 'free-pro', daily: 'activity', machines: 'automations',
  money: 'ai-spending', spend: 'ai-spending', songs: 'shared-tracks',
};

export interface AdminView { page: Page; userId: string | null }

export const isAdminPath = (pathname: string) => pathname === '/admin' || pathname.startsWith('/admin/');

/** The view an address asks for; null when it is not one (redirectFor says where it goes). */
export function parseAdminPath(pathname: string): AdminView | null {
  // from PAGES, so a new page is never left out of the address
  const m = new RegExp(`^/admin/(${PAGES.join('|')})(?:/([^/]+))?/?$`).exec(pathname);
  if (!m) return null;
  if (m[2] && m[1] !== 'users') return null;
  return { page: m[1] as Page, userId: m[2] ? decodeURIComponent(m[2]) : null };
}

/**
 * Where an address that is not a view goes: an old tab to its new page (the query kept: /admin/tests?id=x stays on that
 * offer), /admin and anything unknown to the Overview. Null for an address that is a view already.
 */
export function redirectFor(pathname: string, search = ''): string | null {
  if (parseAdminPath(pathname)) return null;
  const old = /^\/admin\/([a-z0-9]+)\/?$/.exec(pathname)?.[1];
  if (old && OLD_PAGES[old]) return `/admin/${OLD_PAGES[old]}${search}`;
  return '/admin/overview';
}

export const PLAN_CHIPS = [['free', 'Free'], ['trial', 'Trial'], ['pro', 'Pro'], ['studio', 'Studio'], ['comp', 'Comp'], ['past_due', 'Past due'], ['cancelling', 'Cancelling']] as const;
export const SIGNED_CHIPS = [['7', '7 days'], ['30', '30 days'], ['90', '90 days']] as const;
export const ACTIVITY_CHIPS = [['active7', 'Active in 7 days'], ['near', 'Near allowance'], ['suspended', 'Suspended']] as const;
export const SORTS = ['created', 'last_active', 'ai_period', 'ai_all', 'storage'] as const;
export type Sort = typeof SORTS[number];

export interface UserFilters {
  q: string;
  plan: string | null;
  signed: string | null;
  /** A signup source, or "direct" (none). */
  source: string | null;
  activity: string | null;
  sort: Sort;
  dir: 'asc' | 'desc';
  page: number;
}

export const DEFAULT_FILTERS: UserFilters = { q: '', plan: null, signed: null, source: null, activity: null, sort: 'created', dir: 'desc', page: 1 };

const known = <T extends string>(options: readonly (readonly [T, string])[], v: string | null) => (v && options.some(([k]) => k === v) ? v : null);

export function filtersFromSearch(search: string): UserFilters {
  const p = new URLSearchParams(search);
  const sort = p.get('sort');
  return {
    q: p.get('q') ?? '',
    plan: known(PLAN_CHIPS, p.get('plan')),
    signed: known(SIGNED_CHIPS, p.get('signed')),
    source: p.get('source') || null,
    activity: known(ACTIVITY_CHIPS, p.get('activity')),
    sort: (SORTS as readonly string[]).includes(sort ?? '') ? sort as Sort : 'created',
    dir: p.get('dir') === 'asc' ? 'asc' : 'desc',
    page: Math.max(1, Math.floor(Number(p.get('page'))) || 1),
  };
}

/** The query for some filters ("" for none), defaults left out, always in the same order. */
export function filtersToSearch(f: UserFilters): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q.trim());
  for (const k of ['plan', 'signed', 'source', 'activity'] as const) if (f[k]) p.set(k, f[k]!);
  if (f.sort !== 'created' || f.dir !== 'desc') { p.set('sort', f.sort); p.set('dir', f.dir); }
  if (f.page > 1) p.set('page', String(f.page));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Filters with one group changed; any change of filter goes back to the first page. */
export const withFilter = (f: UserFilters, change: Partial<UserFilters>): UserFilters => ({ ...f, page: 1, ...change });

/** A column header's click: the same column flips the order, another one starts with the largest first. */
export const withSort = (f: UserFilters, sort: Sort): UserFilters =>
  ({ ...f, page: 1, sort, dir: f.sort === sort ? (f.dir === 'desc' ? 'asc' : 'desc') : 'desc' });

export const usersHref = (f: UserFilters) => `/admin/users${filtersToSearch(f)}`;
/** A user's page, carrying the list's query for the way back. */
export const userHref = (id: string, f: UserFilters) => `/admin/users/${encodeURIComponent(id)}${filtersToSearch(f)}`;
