// /admin (hosted mode): the owner's dashboard. A left sidebar (Overview, Activity, then the groups Users, Subscriptions, Growth, Content, Reports, System), a breadcrumb bar, and one page per address (adminRoute.ts);
// on a phone the sidebar folds into a menu button. Everything comes from /api/admin/*, which answers only the admins
// (Settings, Team; 403 for everyone else). Moving around is history pushState, so the back button and bookmarks work.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ServerError } from '../api';
import { Mark } from '../brand/Mark';
import { ThemeToggle } from '../landing/DocPage';
import { filtersFromSearch, groupOf, GROUPS, PAGE_NAMES, parseAdminPath, redirectFor, type Page } from './adminRoute';
import { Activity } from './Activity';
import { AiSpending } from './AiSpending';
import { AuditLog } from './AuditLog';
import { Automations } from './Automations';
import { Emails } from './Emails';
import { FreePro } from './FreePro';
import { Funnel } from './Funnel';
import { Issues } from './Issues';
import { Overview } from './Overview';
import { Payments } from './Payments';
import { Retention } from './Retention';
import { Revenue } from './Revenue';
import { Settings } from './Settings';
import { SharedTracks } from './SharedTracks';
import { Subscriptions } from './Subscriptions';
import { Unmet } from './Unmet';
import { UserPage, Users } from './Users';
import type { OnError } from './ui';
import { ChipGroup, Go, Link } from './nav';
import './admin.css';

export { ChipGroup, Link };

interface Loc { pathname: string; search: string }
const here = (): Loc => ({ pathname: window.location.pathname, search: window.location.search });

/** The sidebar's line icons, one per page (sized in CSS). */
const ICONS: Record<Page, ReactNode> = {
  overview: <path d="M3 11l9-7 9 7v9H3z" />,
  activity: <path d="M2 12h4l3-8 5 16 3-8h5" />,
  users: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 15-4 16 0" /></>,
  'free-pro': <><rect x="3" y="8" width="18" height="13" rx="2" /><path d="M12 8v13M3 12h18" /></>,
  subscriptions: <><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" /></>,
  revenue: <path d="M3 20h18M6 16V9M11 16V5M16 16v-6" />,
  payments: <path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1" />,
  retention: <path d="M3 3v18h18M7 14l4-4 3 3 5-6" />,
  funnel: <path d="M3 4h18l-7 8v7l-4 2v-9z" />,
  emails: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></>,
  'shared-tracks': <><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" /></>,
  'ai-spending': <path d="M12 2v20M17 6H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6" />,
  issues: <><path d="M12 3l10 18H2z" /><path d="M12 10v4M12 17v.5" /></>,
  unmet: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 015 .5c0 2-2.5 2-2.5 4M12 17v.5" /></>,
  automations: <path d="M13 2L4 14h7l-1 8 9-12h-7z" />,
  'audit-log': <><path d="M6 3h9l4 4v14H6z" /><path d="M9 12h7M9 16h7" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2" /></>,
};

/** The sidebar: the brand, Overview and Activity, then each group's pages. */
export function Sidebar(props: { page: Page | null }) {
  return (
    <nav className="adm-nav" aria-label="Admin sections">
      {GROUPS.map((g) => (
        <div key={g.label ?? 'top'} className="adm-nav-group">
          {g.label && <div className="adm-nav-label">{g.label}</div>}
          {g.pages.map((p) => (
            <Link key={p} to={`/admin/${p}`} className={`adm-nav-item${props.page === p ? ' on' : ''}`} aria-current={props.page === p ? 'page' : undefined}>
              <svg viewBox="0 0 24 24" aria-hidden="true" className="adm-nav-icon">{ICONS[p]}</svg>
              <span>{PAGE_NAMES[p]}</span>
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function AdminPage() {
  const [loc, setLoc] = useState<Loc>(here);
  const [forbidden, setForbidden] = useState(false);
  const [menu, setMenu] = useState(false);
  const main = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const back = () => setLoc(here());
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const go = (to: string, replace = false) => {
    window.history[replace ? 'replaceState' : 'pushState'](null, '', to);
    setLoc(here());
  };
  const view = parseAdminPath(loc.pathname);
  // /admin, an old tab's address or an unknown one: its new page (the query kept)
  useEffect(() => {
    const to = redirectFor(loc.pathname, loc.search);
    if (to) go(to, true);
  }, [loc.pathname]);   // eslint-disable-line react-hooks/exhaustive-deps
  // a new page starts at the top (a filter change keeps the place); the phone's menu closes
  useEffect(() => {
    main.current?.scrollTo?.({ top: 0 });
    setMenu(false);
  }, [loc.pathname]);
  const onError: OnError = (e, set) => {
    if (e instanceof ServerError && e.status === 403) setForbidden(true);
    else set((e as Error).message);
  };
  if (forbidden) {
    return (
      <main className="admin admin-denied">
        <div className="admin-denied-card">
          <h1>Not allowed</h1>
          <p>Only the people who run Shawarma can open this page.</p>
          <a className="btn btn-primary" href="/">Back to your tracks</a>
        </div>
      </main>
    );
  }
  const page = view?.page ?? null;
  const group = page ? groupOf(page) : null;
  return (
    <Go.Provider value={go}>
      <main className="admin adm">
        <aside className={`adm-side${menu ? ' open' : ''}`} id="adm-side">
          <div className="adm-brand">
            <a className="wordmark admin-brand" href="/"><Mark size={26} />Shawarma</a>
            <span className="adm-brand-tag">Admin</span>
          </div>
          <Sidebar page={page} />
          <div className="adm-side-foot"><ThemeToggle /><a className="adm-back" href="/">Back to your tracks</a></div>
        </aside>
        {menu && <button type="button" className="adm-scrim" aria-label="Close the menu" onClick={() => setMenu(false)} />}
        <div className="adm-main" ref={main}>
          <header className="adm-top">
            <button type="button" className="adm-menu" aria-label="Menu" aria-expanded={menu} aria-controls="adm-side" onClick={() => setMenu(!menu)}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
            </button>
            <nav className="adm-crumb" aria-label="Breadcrumb">
              {group && !(view?.userId && group === PAGE_NAMES.users) && <span className="adm-crumb-group">{group} /</span>}
              {page && (view?.userId ? <><Link to={`/admin/users${loc.search}`}>Users</Link><span className="adm-crumb-group">/</span><b>Person</b></> : <b>{PAGE_NAMES[page]}</b>)}
            </nav>
          </header>
          <div className="adm-page">
            {page === 'overview' && <Overview onError={onError} Link={Link} />}
            {page === 'activity' && <Activity search={loc.search} onError={onError} Link={Link} />}
            {page === 'users' && (view!.userId
              ? <UserPage key={view!.userId} id={view!.userId} filters={filtersFromSearch(loc.search)} onError={onError} />
              : <Users search={loc.search} onError={onError} />)}
            {page === 'free-pro' && <FreePro search={loc.search} onError={onError} Link={Link} />}
            {page === 'subscriptions' && <Subscriptions onError={onError} Link={Link} />}
            {page === 'revenue' && <Revenue onError={onError} />}
            {page === 'payments' && <Payments onError={onError} Link={Link} />}
            {page === 'retention' && <Retention onError={onError} />}
            {page === 'funnel' && <Funnel search={loc.search} onError={onError} />}
            {page === 'emails' && <Emails onError={onError} />}
            {page === 'shared-tracks' && <SharedTracks onError={onError} />}
            {page === 'ai-spending' && <AiSpending onError={onError} Link={Link} />}
            {page === 'issues' && <Issues onError={onError} />}
            {page === 'unmet' && <Unmet onError={onError} Link={Link} />}
            {page === 'automations' && <Automations onError={onError} Link={Link} />}
            {page === 'audit-log' && <AuditLog onError={onError} Link={Link} />}
            {page === 'settings' && <Settings onError={onError} />}
          </div>
        </div>
      </main>
    </Go.Provider>
  );
}
