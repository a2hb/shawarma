// My tracks on a phone (mock v3, after the Claude app's chat list): a screen of its own with a big title, a search
// field, and one row per track (its name and when it last changed), ✕ to go back to the chat and a round + for a new
// track. The account is one row at the foot.
import { useState, type ReactNode, type RefObject } from 'react';
import type { ProjectSummary } from '@shawarma/shared';
import { PhoneSheet, PlusIcon, SearchIcon } from './PhoneShell';
import { formatDate, locale, t } from '../i18n';
import { useFriend } from '../friend/store';

const DAY = 24 * 3600 * 1000;

/** When a track last changed, as a chat list says it: "2 min ago", "3 hours ago", "Yesterday", "Monday", "Oct 28". */
export function trackDate(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const ms = now.getTime() - d.getTime();
  if (!Number.isFinite(ms)) return '';
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
  if (ms < 60_000) return capital(rtf.format(0, 'minute'));
  if (ms < 3600_000) return capital(rtf.format(-Math.floor(ms / 60_000), 'minute'));
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (d.getTime() >= startOfToday) return capital(rtf.format(-Math.floor(ms / 3600_000), 'hour'));
  if (d.getTime() >= startOfToday - DAY) return capital(rtf.format(-1, 'day'));
  if (d.getTime() >= startOfToday - 6 * DAY) return formatDate(d, { weekday: 'long' });
  return formatDate(d, d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
}

export function PhoneTracks(props: {
  projects: ProjectSummary[];
  currentId: string | null;
  onOpen(id: string): void;
  onNew(): void;
  onClose(): void;
  returnTo: RefObject<HTMLElement | null>;
  /** The account row (hosted) or Settings (local mode). */
  foot: ReactNode;
  busy?: boolean;
}) {
  const friendDots = useFriend().dots;
  const [query, setQuery] = useState('');
  const q = query.trim().toLocaleLowerCase();
  const shown = [...props.projects]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .filter((p) => !q || p.name.toLocaleLowerCase().includes(q));
  return (
    <PhoneSheet full label={t('studio.app.tabMyTracks')} onClose={props.onClose} returnTo={props.returnTo} className="phone-tracks"
      end={<button type="button" className="phone-round" aria-label={t('studio.sidebar.newTrack')} disabled={props.busy} onClick={props.onNew}><PlusIcon /></button>}
      foot={<div className="phone-tracks-foot">{props.foot}</div>}>
      <h1 className="phone-sheet-title">{t('studio.app.tabMyTracks')}</h1>
      <label className="phone-search">
        <SearchIcon />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('studio.phone.search')} aria-label={t('studio.phone.searchLabel')} autoComplete="off" />
      </label>
      <p className="phone-tracks-label">{t('studio.phone.recent')}</p>
      <ul className="phone-tracks-list">
        {shown.map((p) => (
          <li key={p.id}>
            <button type="button" className="phone-track-row" aria-current={p.id === props.currentId ? 'page' : undefined} onClick={() => props.onOpen(p.id)}>
              <strong>{p.name}{friendDots[p.id] > 0 && <> <span className="friend-dot" role="img" aria-label={t('chat.pass.dot')} /></>}</strong>
              <span>{trackDate(p.updatedAt)}</span>
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="phone-tracks-none">{t('studio.phone.noMatch')}</li>}
      </ul>
    </PhoneSheet>
  );
}
