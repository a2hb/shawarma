// Where the app shows the game table (App.tsx mounts these, a line each): the laptop's Board tab, the phone's Board
// screen with its way in on the play bar, and what the chat sends along for a track that is a set. The room is the same
// as on the public page (/table), with the person's own scenes in it.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { findScenes, hasScenes, type Night, type Scene, type Theme } from '@shawarma/shared';
import { PhoneSheet } from '../shell/PhoneShell';
import { t } from '../i18n';
import { freeLimitCard } from '../account/billingCopy';
import type { BillingStatus } from '../account/billingApi';
import type { ChatLimit } from '../chat/chatModel';
import { track } from '../seo/track';
import { getRuntime } from '../runtime/client';
import { sceneIsFrom, tableChecks } from './checks';
import { LinkSheet } from './link/LinkSheet';
import { resumeLink } from './link/host';
import { OwnOrder } from './night/OwnOrder';
import { loadNights, ownNightId, ownView, saveNight, useNights } from './night/store';
import { InviteButton } from './PublicRoom';
import { keepSession } from './session';
import { ThemePads, ThemeSheet } from './Themes';
import { getShare } from '../songs/api';
import { shareNow } from '../songs/shareNow';
import { OtherDevice } from './OtherDevice';
import { Room } from './Room';
import { Sheet } from './Sheet';
import { offAll, useTable } from './store';

/** What a chat request carries for the board: the app's own word that this is a set (never read from the person's text). */
export type BoardIntent = 'board';
export const boardIntent = (code: string, asked?: BoardIntent): { intent?: BoardIntent } => (asked === 'board' || hasScenes(code) ? { intent: 'board' } : {});

/**
 * Why "Change this scene" cannot be used now, or null: at a plan limit the chat's box is switched off under the limit
 * card (chat/asks.ts), so the board says so itself instead of writing into a box that cannot send. Free's week of free
 * changes used: the limit card's own words (used, and the day the next ones come); any other limit: the server's words.
 */
export function sceneChangeOff(limit: ChatLimit | null, billing: Pick<BillingStatus, 'plan' | 'freeReplies'> | null | undefined, now: number = Date.now()): string | null {
  if (!limit) return null;
  const card = limit.code === 'pro_required' ? freeLimitCard(billing ? { ...billing, ...(billing.freeReplies ? { freeReplies: { ...billing.freeReplies, left: 0 } } : {}) } : billing, now) : null;
  return card ? `${card.used} ${card.next}` : limit.message;
}

/** The words "Change this scene" puts in the message box. */
export const changeSceneDraft = (scene: Scene) => t('studio.board.changeDraft', { name: scene.name });

/**
 * The open track's scenes (none: no Board anywhere). Another track on screen: the table of the last one goes quiet. A reply
 * that landed and turned a track with no scenes into a set is counted once as "board-made" (`landed`: the change in
 * the review bar, with the code before it).
 */
export function useScenes(code: string, projectId: string | null, landed?: { id: string; beforeCode: string } | null): Scene[] {
  const scenes = useMemo(() => findScenes(code), [code]);
  // (a track saved for the first time gets its id: the same table)
  const was = useRef(projectId);
  useEffect(() => { if (was.current && was.current !== projectId) offAll(); was.current = projectId; }, [projectId]);
  const counted = useRef<string | null>(null);
  useEffect(() => {
    if (!landed || counted.current === landed.id || !scenes.length || hasScenes(landed.beforeCode)) return;
    counted.current = landed.id;
    track('board-made', { scenes: String(scenes.length) });
  }, [landed?.id, scenes.length]);   // eslint-disable-line react-hooks/exhaustive-deps
  return scenes;
}

type Common = { name: string; code: string; projectId: string | null; hosted: boolean; onChangeScene(scene: Scene): void; /** sceneChangeOff's words, or null. */ changeOff?: string | null };

const ChangeIcon = () => <svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500" /></svg>;
const OrderIcon = () => <svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h9M4 12h9M4 18h6M17 5v14M14 16l3 3 3-3" /></svg>;
const DeviceIcon = () => <svg className="tb-ic" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d="M5 5h14v11H5zM2.500 19.500h19" /></svg>;

/** The person's own table, live from the track's code: a change that lands is in the room at once, and waits for a tap. */
export function OwnRoom(p: Common & { keys?: boolean }) {
  // notes, themes and the order are kept next to the track, never in its code
  const nights = useNights();
  const keptId = p.projectId ? ownNightId(p.projectId) : null;
  const kept = nights.nights.find((n) => n.id === keptId);
  const view = useMemo(() => ownView(p.projectId, p.name, p.code, kept), [p.projectId, p.name, p.code, kept]);
  useEffect(() => { void loadNights(p.hosted); const end = keepSession(); return end; }, [p.hosted]);
  useEffect(() => { if (p.projectId) void resumeLink(p.projectId); }, [p.projectId]);
  const scenes = useMemo(() => findScenes(p.code), [p.code]);
  const b = useTable();
  const [open, setOpen] = useState<'other' | 'off' | 'link' | 'notes' | { theme: Theme | null } | null>(null);
  useEffect(() => {
    for (const s of view.scenes) sceneIsFrom(s.code, p.code);
    const rt = getRuntime();
    const base = rt.currentPrecheck();
    const checks = tableChecks(base);
    rt.setPrecheck(checks);
    return () => { if (rt.currentPrecheck() === checks) rt.setPrecheck(base); };
  }, [view, p.code]);
  const playing = view.scenes.find((s) => s.id === (b.next ?? b.scene ?? b.last)) ?? view.scenes[0];
  const chosen = scenes.find((s) => s.name === playing?.name) ?? scenes[0];
  const keep = (x: Partial<Night>) => { if (keptId) saveNight({ ...(kept ?? { v: 1, id: keptId, name: p.name, at: 0, themes: [], scenes: view.scenes.map((s, i) => ({ id: `s${i}`, src: { own: s.name } })) }), ...x }); };
  const themes = kept?.themes ?? [];
  // the players hear the saved track, from its share link (the same rules as Share)
  const share = async () => { const { share: s } = await getShare(p.projectId!); const fresh = s?.shared && !s.takenDown && s.upToDate ? s : (await shareNow(p.projectId!, Boolean(s?.shared && !s.upToDate))).share; return { id: fresh.id, prefix: p.projectId! }; };
  return (
    <Room view={view} keys={p.keys} tools={<>
      <button type="button" className="tb-tool tb-change" onClick={() => (p.changeOff ? setOpen('off') : p.onChangeScene(chosen))} title={t('studio.board.changeNote')}><ChangeIcon /><span>{t('studio.board.changeScene')}</span></button>
      {p.hosted && p.projectId && <button type="button" className="tb-tool tb-other" aria-label={t('studio.board.other')} title={t('studio.board.other')} onClick={() => setOpen('other')}><DeviceIcon /></button>}
      {p.projectId && <button type="button" className="tb-tool tb-other" aria-label={t('table.order')} title={t('table.order')} onClick={() => setOpen('notes')}><OrderIcon /></button>}
      {p.hosted && p.projectId && <InviteButton onClick={() => setOpen('link')} />}
    </>} themes={keptId ? <ThemePads themes={themes} onAdd={() => setOpen({ theme: null })} onEdit={(theme) => setOpen({ theme })} /> : undefined}
      over={open === 'link' ? <LinkSheet share={share} onClose={() => setOpen(null)} />
      : open === 'notes' ? <OwnOrder view={view} onChange={(rows) => keep({ scenes: rows })} onClose={() => setOpen(null)} />
      : open && typeof open === 'object' ? <ThemeSheet theme={open.theme} onClose={() => setOpen(null)} onSave={(x) => { keep({ themes: themes.some((o) => o.id === x.id) ? themes.map((o) => (o.id === x.id ? x : o)) : [...themes, x].slice(0, 12) }); setOpen(null); }} {...(open.theme ? { onDrop: () => { keep({ themes: themes.filter((o) => o.id !== open.theme!.id) }); setOpen(null); } } : {})} />
      : open === 'other' && p.projectId ? <Sheet title={t('studio.board.other')} onClose={() => setOpen(null)}><OtherDevice projectId={p.projectId} /></Sheet>
      : open === 'off' && p.changeOff ? <Sheet title={t('studio.board.changeScene')} onClose={() => setOpen(null)}><p role="status">{p.changeOff}</p></Sheet> : undefined} />
  );
}

/** The laptop's Board tab. `change`: the one review bar of a change that just landed (Before / After, Undo), as under the track. */
export function BoardPane(p: Common & { change?: ReactNode }) {
  const { change, ...own } = p;
  return <div className="tb-pane"><OwnRoom {...own} />{change}</div>;
}

/** A phone: the table as a screen of its own, over the chat (like My tracks). */
export function BoardScreen(p: Common & { onClose(): void; returnTo?: RefObject<HTMLElement | null> }) {
  const { onClose, returnTo, ...own } = p;
  return (
    <PhoneSheet full label={t('studio.board.screen', { name: p.name })} onClose={onClose} returnTo={returnTo} className="tb-phone-screen">
      <OwnRoom {...own} />
    </PhoneSheet>
  );
}

const BoardIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></svg>;

/** A phone's chat: the way to the board, on the play bar. */
export function BoardDock({ scenes, onOpen, buttonRef }: { scenes: Scene[]; onOpen(): void; buttonRef?: RefObject<HTMLButtonElement | null> }) {
  if (!scenes.length) return null;
  return (
    <div className="board-dock">
      <BoardIcon />
      <span>{t('studio.board.dock', { count: scenes.length })}</span>
      <button ref={buttonRef} type="button" className="btn btn-primary" aria-haspopup="dialog" onClick={onOpen}>{t('studio.board.open')}</button>
    </div>
  );
}
