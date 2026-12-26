// The room on /table: the seven ready tables and the person's own game nights, to play with no account. The address
// keeps the table (/table#dungeon, /table#night-<id> for a night of this browser), so a link or a reload opens the
// right one. `board`: the same room on /table/b/<id>, with a board another game master shared
// (night/SharedBoardPage.tsx). /table#night=… is such a board from up to, whole in its address. Prerendered with the
// first table; mountPublic.tsx makes it live.
import { useEffect, useMemo, useState } from 'react';
import { nightFromHash, type Night, type Theme } from '@shawarma/shared';
import { href, t } from '../i18n';
import { serverErrorText } from '../songs/pageError';
import { track } from '../seo/track';
import { READY_IDS, isReadyId, type ReadyId } from './ready';
import { readyName, readyView } from './doc';
import { LinkSheet } from './link/LinkSheet';
import { resumeLink, useLink } from './link/host';
import { NightEditor, NightsSheet, NotesSheet } from './night/NightSheets';
import { countCopy, reportBoard, useShares, useSharing } from './night/share';
import { ShareSheet } from './night/ShareSheet';
import { newNight, nightView, saveNight, setLoose, useNights } from './night/store';
import { Room } from './Room';
import { keepSession } from './session';
import { Sheet } from './Sheet';
import { ThemePads, ThemeSheet } from './Themes';

type On = { ready: ReadyId } | { night: string } | { shared: Night };
type Open = { kind: 'nights' | 'notes' | 'link' | 'report' } | { kind: 'edit' | 'share'; id: string } | { kind: 'theme'; theme: Theme | null } | null;
const fromHash = (hash: string): On | null => { const id = hash.replace(/^#/, ''); if (isReadyId(id)) return { ready: id }; if (/^night-\w{1,80}$/.test(id)) return { night: id.slice(6) }; const n = nightFromHash(hash); return n ? { shared: n } : null; };

const NightIcon = () => <svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d="M5 5h10a4 4 0 0 1 4 4v10H9a4 4 0 0 1-4-4zM9 9h6M9 13h6" /></svg>;
export const InviteIcon = () => <svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20c.5-4 3-6 6.500-6s6 2 6.500 6M18 8v6M21 11h-6" /></svg>;
export function InviteButton({ onClick }: { onClick(): void }) {
  const l = useLink();
  const on = l.kind === 'on';
  return <button type="button" className={`tb-tool tb-invite${on ? ' ok' : ''}`} onClick={onClick} title={t('table.link')}><InviteIcon /><span>{on ? t('table.link.on', { count: l.players }) : t('table.link.short')}</span></button>;
}

/** "Report this board", as on a shared track (table/BoardPage.tsx). */
function ReportBoard({ id, onClose }: { id: string; onClose(): void }) {
  const [reason, setReason] = useState('');
  const [state, setState] = useState<'open' | 'sent'>('open');
  const [error, setError] = useState('');
  const send = async () => { setError(''); try { await reportBoard(id, reason); setState('sent'); } catch (e) { setError(serverErrorText(e)); } };
  return (
    <Sheet title={t('table.board.report')} onClose={onClose}>
      {state === 'sent' ? <p role="status">{t('table.board.reportThanks')}</p> : <>
        <label className="tb-field">{t('table.board.reportWhy')}<textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
        {error && <p className="tb-err" role="alert">{error}</p>}
        <div className="tb-row"><button type="button" className="tb-go" onClick={() => void send()}>{t('chat.trackPage.sendReport')}</button></div>
      </>}
    </Sheet>
  );
}

export function PublicRoom({ start, board }: { start?: ReadyId; board?: { id: string; night: Night } }) {
  const [on, setOn] = useState<On>(board ? { shared: board.night } : { ready: start ?? 'tavern' });
  /** A board just made from notes: the line that says so, and the scenes the notes did not name. */
  const [made, setMade] = useState<{ id: string; guesses: string[]; seen: boolean } | null>(null);
  const sharing = useSharing(), shares = useShares();
  const [open, setOpen] = useState<Open>(null);
  const nights = useNights();
  useEffect(() => {
    const read = () => { const h = fromHash(window.location.hash); if (h) setOn(h); };
    read();
    window.addEventListener('hashchange', read);
    const end = keepSession();
    void resumeLink();
    return () => { window.removeEventListener('hashchange', read); end(); };
  }, []);
  const night = 'night' in on ? nights.nights.find((n) => n.id === on.night) : 'shared' in on ? on.shared : undefined;
  const ready = 'ready' in on ? on.ready : 'tavern';
  const mine = 'night' in on && night;
  const themes = mine ? night.themes : 'shared' in on ? on.shared.themes : nights.loose;
  const view = useMemo(() => (night ? nightView(night) : { ...readyView(ready), themes: nights.loose }), [night, ready, nights.loose]);
  const pick = (x: ReadyId) => { setOn({ ready: x }); window.history.replaceState(null, '', `#${x}`); };
  const go = (id: string) => { setOn({ night: id }); setOpen(null); window.history.replaceState(null, '', `${href('/table')}#night-${id}`); };
  const keep = (all?: Theme[]) => { if (!('shared' in on)) return; if (board) countCopy(board.id); track('table-copy'); go(newNight(on.shared.name, on.shared.scenes, { themes: all ?? on.shared.themes }).id); };
  const fromNotes = (id: string, guesses: string[]) => { setMade({ id, guesses, seen: false }); go(id); };
  const setThemes = (all: Theme[]) => { if (mine) saveNight({ ...night, themes: all }); else if ('shared' in on) keep(all); else setLoose(all); };
  const editing = open?.kind === 'edit' || open?.kind === 'share' ? nights.nights.find((n) => n.id === open.id) : undefined;
  const over = !open ? undefined
    : open.kind === 'nights' ? <NightsSheet onOpen={go} onEdit={(id) => setOpen({ kind: 'edit', id })} onNotes={() => setOpen({ kind: 'notes' })} onShare={(id) => setOpen({ kind: 'share', id })} onClose={() => setOpen(null)} />
      : open.kind === 'notes' ? <NotesSheet onMade={fromNotes} onClose={() => setOpen(null)} />
        : open.kind === 'report' && board ? <ReportBoard id={board.id} onClose={() => setOpen(null)} />
        : open.kind === 'link' ? <LinkSheet onClose={() => setOpen(null)} />
          : open.kind === 'theme' ? <ThemeSheet key={open.theme?.id ?? 'new'} theme={open.theme} onClose={() => setOpen(null)}
            onSave={(x) => { setThemes(themes.some((o) => o.id === x.id) ? themes.map((o) => (o.id === x.id ? x : o)) : [...themes, x].slice(0, 12)); setOpen(null); }}
            {...(open.theme ? { onDrop: () => { setThemes(themes.filter((o) => o.id !== open.theme!.id)); setOpen(null); } } : {})} />
            : editing && open.kind === 'share' ? <ShareSheet night={editing} onInvite={() => setOpen({ kind: 'link' })} onClose={() => setOpen(null)} />
            : editing ? <NightEditor night={editing} guesses={made?.id === editing.id ? made.guesses : []} onDone={() => go(editing.id)} /> : undefined;
  const shared = 'shared' in on;
  const line = shared ? <p className="tb-strip"><span>{t('table.board.someone')}</span><button type="button" className="tb-keep" onClick={() => keep()}>{t('table.nights.keep')}</button></p>
    : mine && made?.id === night.id && !made.seen ? <p className="tb-strip" role="status"><span>{t('table.notes.made', { count: view.scenes.length })} {t(made.guesses.length ? 'table.notes.madeGuess' : 'table.notes.madeChange')}</span>
      <button type="button" className="tb-keep" onClick={() => setOpen({ kind: 'edit', id: night.id })}>{t('table.edit')}</button>
      <button type="button" className="tb-strip-off" aria-label={t('table.close')} onClick={() => setMade({ ...made, seen: true })}><svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round"><path d="M7 7l10 10M17 7 7 17" /></svg></button></p> : null;
  return (
    <Room view={view} title={<h1 className="tb-title">{board && shared ? night?.name || t('table.nights.unnamed') : t('table.page.h1')}</h1>} over={over} own={Boolean(night) || themes.length > 0}
      {...(board && shared ? { more: <p className="tb-report"><button type="button" className="tb-quiet" onClick={() => setOpen({ kind: 'report' })}>{t('table.board.report')}</button></p> } : {})}
      tools={<><button type="button" className="tb-tool tb-nights" title={t('table.nights')} onClick={() => setOpen({ kind: 'nights' })}><NightIcon /><span>{t('table.nights')}</span></button><InviteButton onClick={() => setOpen({ kind: 'link' })} /></>}
      themes={<ThemePads themes={themes} onAdd={() => setOpen({ kind: 'theme', theme: null })} onEdit={(theme) => setOpen({ kind: 'theme', theme })} />}
      picker={<div className="tb-lead">{!(board && shared) && <nav className="tb-picker" aria-label={t('table.tables')}>
        {night && <button type="button" aria-pressed="true" data-pick="night" onClick={() => (mine ? setOpen({ kind: 'edit', id: night.id }) : undefined)}>{night.name || t('table.nights.unnamed')}</button>}
        {mine && (sharing || shares[night.id]) && <button type="button" className="tb-keep" onClick={() => setOpen({ kind: 'share', id: night.id })}>{t(shares[night.id] ? 'table.board.shared' : 'table.board.share')}</button>}
        {READY_IDS.map((x) => <button key={x} type="button" aria-pressed={!night && x === ready} data-pick={x} onClick={() => pick(x)}>{readyName(x)}</button>)}</nav>}{line}</div>} />
  );
}
