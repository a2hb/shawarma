// "For games": the track as files a game can use as they are (server/src/render/gamePack.ts). On a laptop it is a card
// of the Downloads tab, under the parts pack; on a phone a line of the ⋯ list opens a sheet. It stands on the parts
// pack's rails (PartsPack.tsx usePartsPack, partsApi.ts) with its own words. The game set (menu, level, boss,
// win, lose, all on one melody) is made here by rule, as a new track; the chat is asked for one only when the track has
// no melody, and for more parts when it has too few for three levels. Pro, like the parts pack: the server decides (server/src/http/gameGate.ts), this only opens the wall.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { lang, t } from '../i18n';
import { track } from '../seo/track';
import { useBigSheet } from '../shell/bigSheet';
import { DialogFrame } from '../shell/dialog';
import { CloseIcon, type MenuAction } from '../shell/PhoneShell';
import { formatBytes } from './ExportsTab';
import { DownloadGlyph, usePartsPack, type Pack } from './PartsPack';
import { packBusy, packReady, saveLink, type PackView } from './partsApi';
import './partsPack.css';

/** What a card asks the chat for. `board`: a set of scenes (the board's intent). */
export type GameAsk = (words: string, board: boolean) => void;
export interface GameProps {
  onWall(): void;
  /** Absent: no chat here, so no asks. */
  onAsk?: GameAsk;
  /** The track is a set of scenes already (board/): nothing to turn into one. */
  scenes: boolean;
  /** One theme for a whole game (themeSet.ts), by rule: absent where a track cannot be made. */
  theme?: ThemeFrom;
}
export interface ThemeFrom {
  /** This track's scenes, by name, and the person's other tracks. */
  sceneNames: string[];
  others: { id: string; name: string }[];
  /** Makes the new track and opens it, or says why not ('no-tune': nothing in it plays a melody). */
  make(from: ThemeSource): Promise<{ ok: true } | { ok: false; error: 'no-tune' | string }>;
}
export type ThemeSource = { scene?: number } | { project: string };

/** The page that shows the web player playing a real track (public/game). */
export const gameExampleHref = () => `/game/example.html?lang=${lang()}`;

const NAMED = new Set(['menu', 'level', 'boss', 'loop', 'win', 'lose']);
/** A file's name in words: the known ones in the page's language, a scene by its own name. */
const named = (x: { name: string; title: string }) => (NAMED.has(x.name) ? t(`studio.game.name.${x.name as 'menu'}`) : x.title);

export interface GameRow { id: 'music' | 'levels' | 'short' | 'speed' | 'engines' | 'web' | 'texts'; what: string; value: string }

/** The card's list: what the zip holds; once it is made, this track's own music, speed and key. */
export function gameRows(v: PackView): GameRow[] {
  const made = packReady(v)?.manifest?.game;
  const join = (l: string[]) => l.join(t('studio.game.comma'));
  const row = (id: GameRow['id'], value: string): GameRow => ({ id, what: t(`studio.game.row.${id}`), value });
  const music = made ? join(made.tracks.map(named)) : t('studio.game.music');
  return [
    row('music', made?.intro ? t('studio.game.withIntro', { names: music }) : music),
    ...(!made || made.layers ? [row('levels', t('studio.game.levels'))] : []),
    ...(!made || made.stingers ? [row('short', t('studio.game.short'))] : []),
    ...(made ? [row('speed', made.key ? t('studio.game.speedKey', { bpm: made.bpm, key: made.key }) : t('studio.game.speed', { bpm: made.bpm }))] : []),
    ...(!made || made.stem ? [row('engines', t('studio.game.engines'))] : []),
    row('web', t('studio.game.web')),
    row('texts', t('studio.game.texts')),
  ];
}

/** The ⋯ list's icon: a game pad. */
export const GameIcon = () => (
  <svg className="phone-icon ic ic-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6.5 5.5h7a4 4 0 0 1 4 4v1.8a2.7 2.7 0 0 1-5 1.4l-.4-.7H7.9l-.4.7a2.7 2.7 0 0 1-5-1.4V9.5a4 4 0 0 1 4-4Z" /><path d="M7 7.7v2.6M5.7 9h2.6M13 8.2v.01M14.5 9.8v.01" />
  </svg>
);

function GameList({ view }: { view: PackView }) {
  return (
    <dl className="game-list">
      {gameRows(view).map((r) => (
        <div key={r.id} className="game-row"><dt>{r.what}</dt><dd><bdi>{r.value}</bdi></dd></div>
      ))}
    </dl>
  );
}

function GameNotes(props: { pack: Pack } & GameProps) {
  const { view, error } = props.pack;
  if (!view) return error ? <p role="alert" className="err-text parts-note">{error}</p> : null;
  const ready = packReady(view);
  const few = ready?.manifest?.game && !ready.manifest.game.layers && !props.scenes;
  return (
    <>
      {view.tooMany !== null && <p className="muted parts-note">{t('studio.game.tooMany', { count: view.tooMany, max: view.maxParts })}</p>}
      {ready && !ready.current && <p className="muted parts-note">{t(ready.oldFiles ? 'studio.game.oldFiles' : 'studio.parts.older')}</p>}
      {few && <p className="muted parts-note">{t('studio.game.few')}</p>}
      {packBusy(view) && <p className="muted parts-note" aria-live="polite">{t('studio.game.wait')}</p>}
      {view.pack?.status === 'failed' && view.pack.code !== 'pack_cancelled' && <p role="alert" className="err-text parts-note">{view.pack.error}</p>}
      {error && <p role="alert" className="err-text parts-note">{error}</p>}
    </>
  );
}

/** How far the files are: "Making the files: 3 of 8". */
const gameProgress = (v: PackView) => (v.pack ? t('studio.game.making', { step: Math.min(v.pack.step + 1, v.pack.steps), steps: v.pack.steps }) : '');

function GameAction(props: { pack: Pack; onWall(): void; phone?: boolean }) {
  const { view, busy, asking, request } = props.pack;
  if (!view) return null;
  const ready = packReady(view);
  const get = () => {
    track('game-open', { plan: view.allowed ? 'paid' : 'free', from: props.phone ? 'phone' : 'laptop' });
    if (!view.allowed) { props.onWall(); return; }
    void request();
  };
  if (busy) {
    return <button type="button" className="btn btn-outline parts-main" disabled aria-busy="true">{gameProgress(view)}</button>;
  }
  if (ready && (ready.current || !view.allowed)) {
    return (
      <button type="button" className="btn btn-primary parts-main" onClick={() => { track('game-download'); saveLink(ready.url!, ready.file!); }}>
        <DownloadGlyph />{t('studio.parts.download', { size: formatBytes(ready.bytes ?? 0) })}
      </button>
    );
  }
  return (
    <button type="button" className={`btn ${view.allowed ? 'btn-primary' : 'btn-outline'} parts-main`} disabled={asking || view.tooMany !== null} onClick={get}>
      {ready ? t('studio.game.again') : t('studio.game.get')}
    </button>
  );
}

/** "One theme, a whole game": where the melody comes from, and one button. It makes a new track; no AI. */
export function ThemeForm(props: { theme: ThemeFrom; scenes: boolean; onAsk?: GameAsk; onDone?(): void }) {
  const { theme } = props;
  const [from, setFrom] = useState(theme.sceneNames.length ? 's0' : 'this');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    setBusy(true); setError(null);
    track('game-set');
    const r = await theme.make(from === 'this' ? {} : from.startsWith('s') ? { scene: Number(from.slice(1)) } : { project: from.slice(2) });
    setBusy(false);
    if (r.ok) props.onDone?.(); else setError(r.error);
  };
  return (
    <form className="game-theme" onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <h4>{t('studio.game.theme')}</h4>
      <p className="muted parts-note">{t('studio.game.themeWhat')}</p>
      <div className="game-theme-row">
        <label>
          <span>{t('studio.game.themeFrom')}</span>
          <select className="export-select" value={from} disabled={busy} onChange={(e) => { setFrom(e.target.value); setError(null); }}>
            {theme.sceneNames.length === 0 && <option value="this">{t('studio.game.themeThis')}</option>}
            {theme.sceneNames.map((n, i) => <option key={i} value={`s${i}`}>{t('studio.game.themeScene', { name: n })}</option>)}
            {theme.others.length > 0 && <optgroup label={t('studio.game.themeOthers')}>{theme.others.map((o) => <option key={o.id} value={`p:${o.id}`}>{o.name}</option>)}</optgroup>}
          </select>
        </label>
        <button type="submit" className="btn btn-outline" disabled={busy} aria-busy={busy}>{busy ? t('studio.game.themeMaking') : t('studio.game.set')}</button>
      </div>
      {error && (
        <div className="game-theme-row" role="alert">
          <p className="err-text parts-note">{error === 'no-tune' ? t('studio.game.themeNone') : error}</p>
          {error === 'no-tune' && from === 'this' && props.onAsk && !props.scenes && <button type="button" className="btn btn-outline" onClick={() => props.onAsk!(t('studio.game.setWords'), true)}>{t('studio.game.setAsk')}</button>}
        </div>
      )}
    </form>
  );
}

/** The quieter row: the set, more parts, the example page, Delete or Stop. */
function GameMore(props: { pack: Pack; onThemeDone?(): void } & GameProps) {
  const { view, busy, remove } = props.pack;
  if (!view) return null;
  const ready = packReady(view);
  const few = Boolean(ready?.manifest?.game && !ready.manifest.game.layers && !props.scenes);
  const { onAsk } = props;
  return (
    <>
    <div className="game-more">
      {onAsk && view.allowed && !busy && few && <button type="button" className="btn btn-outline" onClick={() => onAsk(t('studio.game.moreWords'), false)}>{t('studio.game.more')}</button>}
      <a className="btn btn-ghost" href={gameExampleHref()} target="_blank" rel="noopener" onClick={() => track('game-example')}>{t('studio.game.example')}</a>
      {view.allowed && (ready || busy) && <button type="button" className="btn btn-ghost danger" onClick={() => void remove()}>{busy ? t('studio.parts.stop') : t('studio.delete')}</button>}
    </div>
    {props.theme && view.allowed && !busy && <ThemeForm theme={props.theme} scenes={props.scenes} onAsk={onAsk} onDone={props.onThemeDone} />}
    </>
  );
}

/** Downloads' second card (laptop, and a phone's Downloads). Not shown where the server cannot make the files. */
export function GameCard(props: { projectId: string } & GameProps) {
  const pack = usePartsPack(props.projectId, { onWall: props.onWall, kind: 'game' });
  return <GameCardBody pack={pack} {...props} />;
}

export function GameCardBody(props: { pack: Pack; projectId?: string } & GameProps) {
  const { pack } = props;
  const { view } = pack;
  if (!view?.available) return null;
  return (
    <section className="parts-card game-card" aria-labelledby="game-title">
      <div className="parts-head">
        <div className="parts-intro">
          <h3 id="game-title">{t('studio.game.title')}{!view.allowed && <span className="pill parts-pro">Pro</span>}</h3>
          <p className="muted">{t('studio.game.what')}</p>
        </div>
        <GameAction pack={pack} onWall={props.onWall} />
      </div>
      <GameList view={view} />
      <GameNotes {...props} />
      <GameMore {...props} />
    </section>
  );
}

// ---- the phone's sheet (also what the popover's and a shared page's "For games" open) ---------------------------------

type SheetState = { projectId: string; name: string } | null;
let sheet: SheetState = null;
const listeners = new Set<() => void>();
const setSheet = (s: SheetState) => { sheet = s; listeners.forEach((l) => l()); };
const useSheet = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => sheet, () => null);
export const openGameSheet = (projectId: string, name: string) => setSheet({ projectId, name });

/** The ⋯ list's line: "For games". Free sees what the files are before the wall, so it always opens the sheet. */
export function gameAction(o: { projectId: string | null; name: string; free: boolean }): MenuAction {
  return { label: t('studio.game.title'), icon: <GameIcon />, disabled: !o.projectId, ...(o.free ? { note: 'Pro' } : {}), run: () => { if (o.projectId) openGameSheet(o.projectId, o.name); } };
}

export function GameSheetHost(props: GameProps) {
  const open = useSheet();
  if (!open) return null;
  return <GameSheet key={open.projectId} {...props} projectId={open.projectId} name={open.name} onClose={() => setSheet(null)} />;
}

function GameSheet(props: { projectId: string; name: string; onClose(): void } & GameProps) {
  const phone = useBigSheet();
  const wall = () => { props.onClose(); props.onWall(); };
  const pack = usePartsPack(props.projectId, { onWall: wall, kind: 'game' });
  const ask = props.onAsk && ((words: string, board: boolean) => { props.onClose(); props.onAsk!(words, board); });
  return <GameSheetBody {...props} pack={pack} phone={phone} onWall={wall} onAsk={ask} />;
}

export function GameSheetBody(props: { pack: Pack; projectId?: string; name: string; phone: boolean; onClose(): void } & GameProps) {
  const { pack, phone } = props;
  const { view } = pack;
  return (
    <DialogFrame labelledBy="game-sheet-title" className="parts-sheet game-sheet" phone={phone} onClose={props.onClose} initial={() => document.querySelector<HTMLElement>('.game-sheet')}>
      {phone && <span className="action-sheet-grab" aria-hidden="true" />}
      <div className="modal-head">
        <h2 id="game-sheet-title">{t('studio.game.title')}{view?.available && !view.allowed && <span className="pill parts-pro">Pro</span>}</h2>
        <button type="button" className="btn btn-ghost btn-icon" aria-label={t('studio.close')} onClick={props.onClose}><CloseIcon /></button>
      </div>
      <div className="parts-sheet-body">
        <p className="muted">{t('studio.game.whatNamed', { name: props.name })}</p>
        {view?.available === false && <p className="muted parts-note">{t('studio.game.unavailable')}</p>}
        {view?.available && <GameList view={view} />}
        <GameNotes {...props} />
        {view?.available && <GameMore {...props} onThemeDone={props.onClose} />}
      </div>
      {view?.available && <div className="parts-sheet-foot"><GameAction pack={pack} onWall={props.onWall} phone /></div>}
    </DialogFrame>
  );
}
