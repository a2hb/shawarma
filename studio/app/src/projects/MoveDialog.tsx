import { useId, useMemo, useState } from 'react';
import type { SongGroup } from '@shawarma/shared';
import { Modal } from './Modal';
import { t } from '../i18n';
import { appErrorText } from '../songs/pageError';
import { isEnter } from '../shell/keys';

type Choice = { key: string; label: string; disabled?: boolean; note?: string; run(): void };

/**
 * A track's "Move to album…" (one menu item instead of one per album): a search box that filters as you type,
 * then New album… (the typed name, or asks for one), No album (when it is in one), and the albums, the current
 * one marked and not pickable. Arrow keys move, Enter picks, Escape closes (Modal).
 */
export function MoveDialog(props: {
  trackName: string; groups: SongGroup[]; currentId: string | null;
  onMove(groupId: string | null): void; onCreate(name: string): Promise<void>; onClose(): void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [naming, setNaming] = useState<string | null>(null);   // New album… without a typed name: its name
  const [error, setError] = useState('');
  const listId = useId();
  const q = query.trim();
  const create = async (name: string) => {
    setError('');
    try { await props.onCreate(name); } catch (e) { setError(appErrorText(e)); }
  };
  const choices = useMemo<Choice[]>(() => {
    const albums = props.groups.filter((g) => !q || g.name.toLowerCase().includes(q.toLowerCase()));
    return [
      q ? { key: 'new', label: t('studio.move.newNamed', { name: q }), run: () => void create(q) } : { key: 'new', label: t('studio.move.new'), run: () => setNaming('') },
      ...(props.currentId && (!q || t('studio.move.noAlbum').toLowerCase().includes(q.toLowerCase())) ? [{ key: 'none', label: t('studio.move.noAlbum'), run: () => props.onMove(null) }] : []),
      ...albums.map((g) => g.id === props.currentId
        ? { key: g.id, label: g.name, disabled: true, note: t('studio.move.current'), run: () => {} }
        : { key: g.id, label: g.name, run: () => props.onMove(g.id) }),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.groups, props.currentId, q]);
  const at = Math.min(active, choices.length - 1);
  const step = (by: number) => {
    for (let i = 1; i <= choices.length; i++) {
      const n = (at + by * i + choices.length * i) % choices.length;
      if (!choices[n].disabled) { setActive(n); return; }
    }
  };

  if (naming !== null) {
    return (
      <Modal title={t('studio.albums.newAlbum')} onClose={props.onClose}>
        <form className="modal-section move-new" onSubmit={(e) => { e.preventDefault(); if (naming.trim()) void create(naming.trim()); }}>
          <label className="field">
            <span>{t('studio.albums.name')}</span>
            <input type="text" value={naming} maxLength={80} autoFocus onChange={(e) => setNaming(e.target.value)} />
          </label>
          {error && <p role="alert" className="err-text">{error}</p>}
        </form>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={() => setNaming(null)}>{t('studio.move.back')}</button>
          <button className="btn btn-primary" disabled={!naming.trim()} onClick={() => void create(naming.trim())}>{t('studio.move.createMove')}</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={t('studio.move.title')} onClose={props.onClose} className="move-dialog">
      <div className="modal-section">
        <p className="muted move-what">{props.trackName}</p>
        <input type="text" className="move-search" role="combobox" aria-label={t('studio.move.find')} aria-expanded="true" aria-controls={listId} autoFocus
          aria-activedescendant={choices[at] ? `${listId}-${choices[at].key}` : undefined} placeholder={t('studio.move.find')} value={query}
          onChange={(e) => { setQuery(e.target.value); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); }
            else if (isEnter(e)) { e.preventDefault(); const c = choices[at]; if (c && !c.disabled) c.run(); }
          }} />
        <ul id={listId} className="move-list" role="listbox" aria-label={t('studio.sidebar.albums')}>
          {choices.map((c, i) => (
            <li key={c.key} id={`${listId}-${c.key}`} role="option" aria-selected={i === at} aria-disabled={c.disabled || undefined}
              className={`move-option${i === at ? ' active' : ''}${c.key === 'new' ? ' move-new-option' : ''}`}
              onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (!c.disabled && i !== at) setActive(i); }}
              onClick={() => { if (!c.disabled) c.run(); }}>
              <span className="move-label">{c.label}</span>
              {c.note && <span className="move-note">{c.note}</span>}
            </li>
          ))}
        </ul>
        {q && choices.length === 1 && <p className="muted move-empty">{t('studio.move.noMatch', { query: q })}</p>}
        {error && <p role="alert" className="err-text">{error}</p>}
      </div>
    </Modal>
  );
}
