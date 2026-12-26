import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Mark } from '../brand/Mark';
import { BLANK_TEMPLATE, type SongTemplate } from './templates';
import { blankFor } from './starter';
import './start.css';
import { ReportProblem } from '../feedback/ReportProblem';
import { CloseIcon, MenuIcon } from '../shell/PhoneShell';
import { StylesWall } from './StylesWall';
import { t } from '../i18n';
import type { MessageKey } from '../i18n';
import { track } from '../seo/track';
import { weekChip, type WeekNow } from '../chat/weekIdea';
import { ArabicMode } from '../arabic/ArabicMode';
import { useArabicMode } from '../arabic/state';
import type { ArabicPicks } from '@shawarma/shared';
import { getRuntime } from '../runtime/client';
import { SomeonePanel } from '../someone/SomeonePanel';
import { someoneAsked, takeSomeoneAsk } from '../someone/someone';
import { appErrorText } from '../songs/pageError';
import { wallTracks } from './wall';
import {
  addScene, BOARD_MIN, boardRequest, chooseCard, defaultScenes, peekStartCard, removeScene, sceneIdeasLeft, SCENE_NAME_MAX, takeStartCard,
  type AskCard, type PanelCard,
} from './askCards';
import { useToday } from '../daily/today';
import { TodayBar } from './TodayBar';
import { isEnter } from '../shell/keys';

/** The six ideas to tap, Arabic sounds first. The idea's words are the request. */
export const IDEA_KEYS: readonly MessageKey[] = ['studio.ask.idea1', 'studio.ask.idea2', 'studio.ask.idea3', 'studio.ask.idea4', 'studio.ask.idea5', 'studio.ask.idea6'];
/** WebKit: the tap on Make lands in the song runtime (runtime/client.ts primeOver), so the reply's starter and the new
 *  track can sound with no tap of their own. Stable, for a ref. */
const primeSend = (el: HTMLButtonElement | null) => getRuntime().primeOver(el, 'ask');
/** The longest request the box takes. */
export const ASK_MAX = 1000;

const Icon = ({ children }: { children: ReactNode }) => <span className="ask-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24">{children}</svg></span>;
const CARD_ICONS: Record<AskCard, ReactNode> = {
  describe: <Icon><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></Icon>,
  board: <Icon><g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></g></Icon>,
  someone: <Icon><g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="9" width="17" height="11" rx="1.5" /><path d="M2.5 9h19M12 9v11M12 9c-1.5-4-6-4-6-1.5S10 9 12 9zm0 0c1.5-4 6-4 6-1.5S14 9 12 9z" /></g></Icon>,
  ready: <Icon><path d="M8 5.5l11 6.5-11 6.5z" fill="currentColor" /></Icon>,
};

/**
 * The first screen when no track is open (a new account, the last track deleted, or "New track").
 *  - Describe it (chosen first): the request box, the ideas, this week's idea, Make my track, and Arabic mode's switch
 *    (its pickers open in the panel). `onAsk` makes a new track from the words (the chat's first reply writes it).
 *  - Game night board: the scenes as chips, one request with the intent 'board'.
 *  - For someone: the steps (someone/SomeonePanel.tsx).
 *  - Start from a ready track: the styles wall, or on a laptop over an open track the New track box (`onReady`).
 *    `onPick` creates the project and opens it.
 * Under the Describe it panel, today's track while the daily machine has one (TodayBar.tsx). A phone has the same
 * screen, the cards two by two; its keyboard stays down until the box is tapped.
 */
export function AskFirst(props: {
  phone: boolean;
  /**
   * `intent` 'board': the request is for a set of scenes (the game-night board), said by the person's own tap.
   * `name`: the new track's name (else named after the words); resolves to the new track's id when one was made.
   * `arabic`: Arabic mode's picks, when it is on (arabic/ArabicMode.tsx): they go with the words.
   */
  onAsk(words: string, intent?: 'board', name?: string, arabic?: ArabicPicks): Promise<string | void>;
  /** `copy`: the track is a copy of a ready one from the wall (its chat opens on that, with changes to tap). */
  onPick(t: SongTemplate, copy?: boolean): Promise<void>;
  /** A card of the wall (or today's track) starts to play: whatever the app plays stops. */
  onHear?: () => void;
  /** "Start from a ready track" goes here instead of showing the wall (a laptop's New track box). */
  onReady?: () => void;
  /** A track is open under this screen ("New track"): the way back to it (a laptop's Cancel and Escape). */
  onClose?: () => void;
  /** A phone with tracks: its My tracks button. */
  onTracks?: () => void;
  /** The chat cannot answer (local mode with no key): the ready tracks come first. */
  noChat?: boolean;
  /** How many free changes are left (hosted, on Free), in today's words. */
  freeLine?: string | null;
  onUpgrade?: () => void;
  upgradeLabel?: string;
  onSignOut?: () => void;
  /** There are projects in the trash: a way to bring one back instead. */
  onTrash?: () => void;
  /**
   * The request before this one made no track (its first reply failed, was refused, or changed nothing): its words
   * are back in the box, with why. `id` changes for each one.
   */
  back?: { id: number; words: string; message: string; upgrade: boolean } | null;
  /** Words to start the box with (a daily track's "Make your own from this", landing/askPrefill.ts). `id` changes for each. */
  prefill?: { id: number; words: string; /** Arabic mode's picks the link brought: the mode turns on with them */ arabic?: ArabicPicks | null } | null;
  /** The tap plays the song (false on an iPhone: there it opens the song, whose Play sounds on the first tap). */
  playsOnPick?: boolean;
  /**
   * This week's idea (chat/weekIdea.ts): one more chip, marked "This week". `onMake` makes the track as an idea's tap
   * does. `off`: nothing is left to answer with, so it cannot be tapped (`outLine` says when the new free changes
   * come). Already made: the person's track in its place (`onOpen` opens it).
   */
  week?: { now: WeekNow; off: boolean; outLine: string | null; onMake(): Promise<void>; onOpen(): void } | null;
  /** The card chosen when the screen opens (tests and screenshots; else a link's card, else Describe it). */
  startCard?: AskCard;
  /** The open track's runtime key: today's track gives its document back after playing. */
  songKey?: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; upgrade: boolean } | null>(props.back ? { message: props.back.message, upgrade: props.back.upgrade } : null);
  const [words, setWords] = useState(props.back?.words ?? props.prefill?.words ?? '');
  // the card chosen: one a link asked for ("Make a board" on the home page, "Make one for someone" on a shared track),
  // else Describe it; words brought back or by a link are for the box, so Describe it then
  const [card, setCard] = useState<PanelCard>(() => {
    if (props.back || props.prefill) return 'describe';
    const asked = props.startCard ?? (someoneAsked() ? 'someone' : peekStartCard());
    return asked && asked !== 'ready' ? asked : 'describe';
  });
  const [readyOpen, setReadyOpen] = useState(() => props.startCard === 'ready');
  // a link's card is taken once (after the first render: it may run twice)
  useEffect(() => { takeSomeoneAsk(); takeStartCard(); }, []);
  const [scenes, setScenes] = useState<string[]>(defaultScenes);
  const [adding, setAdding] = useState(false);
  const [newScene, setNewScene] = useState('');
  const ready = readyOpen || Boolean(props.noChat);
  const field = useRef<HTMLTextAreaElement>(null);
  const { phone, onClose } = props;
  const [arabic, setArabic] = useArabicMode();
  const today = useToday(!props.noChat);
  const readyCount = useMemo(() => wallTracks().length, []);

  // a laptop types at once; a phone's keyboard stays down until the box is tapped (the ideas are the first choice)
  useEffect(() => { if (!phone && !ready && card === 'describe') field.current?.focus(); }, [phone, ready, card]);
  useEffect(() => {
    if (!onClose) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.modal-backdrop')) onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  // a track made in Arabic mode: its "Make your own from this" opens the screen with the mode on and the same picks
  useEffect(() => {
    if (props.prefill?.arabic && !props.back) setArabic({ on: true, picks: props.prefill.arabic });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // words brought by a link while this screen is up (a daily track's "Make your own from this")
  const prefillId = props.prefill?.id;
  const shownPrefill = useRef(prefillId);
  useEffect(() => {
    if (!props.prefill || shownPrefill.current === props.prefill.id) return;
    shownPrefill.current = props.prefill.id;
    setWords(props.prefill.words);
    setCard('describe');
    if (props.prefill.arabic) setArabic({ on: true, picks: props.prefill.arabic });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillId]);

  // on the screen still (the work may end after this screen has gone: the track opened)
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // a request that came back with no track while this screen was up (over an open track): its words and why
  const backId = props.back?.id;
  const shownBack = useRef(backId);
  useEffect(() => {
    if (!props.back || shownBack.current === props.back.id) return;
    shownBack.current = props.back.id;
    setWords(props.back.words);
    setError({ message: props.back.message, upgrade: props.back.upgrade });
    setCard('describe');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backId]);

  const run = async (id: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(id);
    setError(null);
    try {
      await work();
    } catch (e) {
      if (mounted.current) setError({ message: appErrorText(e), upgrade: Boolean((e as { canUpgrade?: boolean }).canUpgrade) });
    } finally {
      // whatever the work did (made the track, threw, or only opened the way to Pro and came back): the screen, if
      // it is still here, takes taps again
      if (mounted.current) setBusy(null);
    }
  };
  const pick = (tpl: SongTemplate) => run(tpl.id, () => props.onPick(tpl));
  const week = props.week ?? null;
  const weekOpen = Boolean(week) && !week?.now.made;
  const weekOff = Boolean(week?.off);
  // counted once per showing, while the week's track is still to make
  useEffect(() => { if (weekOpen) track('week-idea-shown', { place: 'ask', state: weekOff ? 'no-changes' : 'open' }); }, [weekOpen]);   // eslint-disable-line react-hooks/exhaustive-deps
  const ask = (text: string, id = 'ask') => { const w = text.trim(); if (w) void run(id, async () => { await (arabic.on ? props.onAsk(w, undefined, undefined, arabic.picks) : props.onAsk(w)); }); };
  const makeBoard = () => { if (scenes.length >= BOARD_MIN) void run('board', async () => { await props.onAsk(boardRequest(scenes), 'board'); }); };

  const tap = (c: AskCard) => {
    if (busy) return;
    const next = chooseCard(card, c);
    track('ask-card', { card: c });
    setError(null);
    if (next.wall) { if (props.onReady) props.onReady(); else setReadyOpen(true); return; }
    setCard(next.panel);
  };

  const problem = error && (
    <div role="alert" className="start-error">
      <p>{error.message}</p>
      {!error.upgrade && <ReportProblem error={error.message} />}
      {error.upgrade && props.onUpgrade && <button className="btn btn-primary" onClick={props.onUpgrade}>{props.upgradeLabel ?? t('studio.start.upgrade')}</button>}
    </div>
  );
  const trash = props.onTrash && <p className="start-trash muted"><button className="btn-link" onClick={props.onTrash}>{t('studio.sidebar.trash')}</button></p>;
  const head = (
    <header className={phone ? 'phone-bar start-phone-bar' : 'start-head'}>
      {phone
        ? (props.onTracks ? <button type="button" className="phone-round labelled" onClick={props.onTracks}><MenuIcon /><span>{t('studio.app.tabMyTracks')}</span></button> : <span />)
        : <span className="wordmark"><Mark size={26} />Shawarma</span>}
      <span className="start-head-end">
        {!phone && props.onClose && <button className="btn btn-ghost" onClick={props.onClose}>{t('studio.cancel')}</button>}
        {props.onSignOut && <button className="btn btn-ghost" onClick={props.onSignOut}>{t('studio.start.signOut')}</button>}
      </span>
    </header>
  );

  if (ready) {
    const toQuestion = () => { setError(null); setReadyOpen(false); };
    return (
      <div className={`start-page start-wall${phone ? ' start-phone' : ''}`}>
        {phone ? (
          <header className="phone-bar start-phone-bar">
            {/* a phone: the round close button goes back to the question (with no chat to ask, to My tracks) */}
            {!props.noChat ? <button type="button" className="phone-round" aria-label={t('studio.phone.close')} disabled={busy !== null} onClick={toQuestion}><CloseIcon /></button>
              : props.onTracks ? <button type="button" className="phone-round labelled" onClick={props.onTracks}><MenuIcon /><span>{t('studio.app.tabMyTracks')}</span></button> : <span />}
            <span className="start-head-end">{props.onSignOut && <button className="btn btn-ghost" onClick={props.onSignOut}>{t('studio.start.signOut')}</button>}</span>
          </header>
        ) : head}
        <main className="start-main wall-main" aria-labelledby="start-title">
          {!phone && !props.noChat && <p className="start-back"><a className="btn-link" href="#ask" aria-disabled={busy !== null || undefined} onClick={(e) => { e.preventDefault(); if (!busy) toQuestion(); }}>{t('studio.wall.back')}</a></p>}
          <h1 id="start-title">{t('studio.wall.title')}</h1>
          <StylesWall busy={busy} onHear={props.onHear} foot={problem}
            onMine={(x) => void run(x.id, () => props.onPick({ id: x.id, name: x.name, description: '', sound: x.sound, code: x.code }, true))}>
            <div className="start-empty">
              <button className="btn btn-outline" disabled={busy !== null} aria-busy={busy === BLANK_TEMPLATE.id} onClick={() => void pick(blankFor())}>
                {busy === BLANK_TEMPLATE.id ? t('studio.start.opening') : t('studio.start.simple')}
              </button>
              <span className="muted">{blankFor().sound}</span>
            </div>
            {trash}
          </StylesWall>
        </main>
      </div>
    );
  }

  // ---- the four cards ----
  const cardText: Record<AskCard, string> = {
    describe: t('studio.ask.card.describeText'),
    board: t('studio.ask.card.boardText'),
    someone: t('studio.ask.card.someoneText'),
    ready: t('studio.ask.card.readyText', { count: readyCount }),
  };
  const cards = (
    <div className="ask-cards" role="group" aria-label={t('studio.ask.cards')}>
      {(['describe', 'board', 'someone'] as const).map((c) => (
        <button key={c} type="button" className="ask-card" data-card={c} aria-pressed={card === c} disabled={busy !== null && busy !== c} onClick={() => tap(c)}>
          {CARD_ICONS[c]}
          <span className="ask-card-name">{t(`studio.ask.card.${c}` as MessageKey)}</span>
          <span className="ask-card-text">{cardText[c]}</span>
        </button>
      ))}
      {/* the ready tracks open the wall (a place of its own, not a panel): a link, as it always was */}
      <a className="ask-card" data-card="ready" href="#ready" aria-disabled={busy !== null || undefined} onClick={(e) => { e.preventDefault(); tap('ready'); }}>
        {CARD_ICONS.ready}
        <span className="ask-card-name">{t('studio.ask.card.ready')}</span>
        <span className="ask-card-text">{cardText.ready}</span>
      </a>
    </div>
  );

  // ---- Describe it ----
  const pickersOn = arabic.on;
  const weekButton = week && !week.now.made && (
    <button type="button" className="idea-chip week" disabled={busy !== null || week.off} aria-busy={busy === 'week'} onClick={() => void run('week', week.onMake)}><b>{weekChip(week.now).label}</b> {weekChip(week.now).idea}</button>
  );
  // Arabic mode's pickers take the six ideas' place, never this week's chip: it keeps a line of its own above them
  const ideas = !pickersOn ? (
    <div className="idea-chips" role="group" aria-label={t('studio.ask.ideas')}>
      {IDEA_KEYS.map((k) => (
        <button key={k} type="button" className="idea-chip" disabled={busy !== null} aria-busy={busy === k} onClick={() => ask(t(k), k)}>{t(k)}</button>
      ))}
      {weekButton}
    </div>
  ) : weekButton && <div className="idea-chips" role="group" aria-label={t('chat.week.new')}>{weekButton}</div>;
  // under the ideas: why the week's chip cannot be tapped, or the track already made from it
  const weekLine = week && (week.now.made
    ? <p className="week-yours"><span id="week-yours">{t('chat.week.yours')}</span><button type="button" className="idea-chip" aria-describedby="week-yours" disabled={busy !== null} onClick={week.onOpen}>{week.now.made.name}</button></p>
    : week.off && week.outLine ? <p className="week-out">{week.outLine}</p> : null);
  const describe = (
    <form className="ask-panel ask-box" onSubmit={(e) => { e.preventDefault(); ask(words); }}>
      <textarea ref={field} id="ask-words" rows={2} value={words} maxLength={ASK_MAX} disabled={busy !== null} placeholder={t(phone ? 'studio.ask.placeholderPhone' : 'studio.ask.placeholder')} aria-labelledby="start-title" enterKeyHint="send"
        onChange={(e) => setWords(e.target.value)}
        onKeyDown={(e) => { if (isEnter(e) && !e.shiftKey) { e.preventDefault(); ask(words); } }} />
      <div className="ask-row">
        {ideas}
        <button ref={primeSend} type="submit" className="ask-make" disabled={busy !== null || !words.trim()} aria-busy={busy === 'ask'}>{busy === 'ask' ? t('studio.start.opening') : t('studio.ask.make')}</button>
      </div>
      {weekLine}
      <ArabicMode value={arabic} onChange={setArabic} disabled={busy !== null} phone={phone} small />
    </form>
  );

  // ---- Game night board ----
  const addTyped = () => { setScenes((s) => addScene(s, newScene)); setNewScene(''); setAdding(false); };
  const ideasLeft = sceneIdeasLeft(scenes);
  const boardPanel = (
    <section className="ask-panel ask-board" aria-labelledby="ask-board-title">
      <h2 id="ask-board-title" className="ask-panel-title">{t('studio.ask.boardTitle')}</h2>
      <div className="scene-chips" role="group" aria-label={t('studio.ask.scenes')}>
        {scenes.map((s) => (
          <button key={s} type="button" className="scene-chip" disabled={busy !== null} aria-label={t('studio.ask.sceneRemove', { name: s })} onClick={() => setScenes((l) => removeScene(l, s))}>
            {s}<svg className="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        ))}
        {adding
          ? <form className="scene-add-form" onSubmit={(e) => { e.preventDefault(); addTyped(); }}>
              {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
              <input className="scene-input" autoFocus value={newScene} maxLength={SCENE_NAME_MAX} aria-label={t('studio.ask.sceneName')} enterKeyHint="done"
                onChange={(e) => setNewScene(e.target.value)} onBlur={() => { if (newScene.trim()) addTyped(); else setAdding(false); }}
                onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setNewScene(''); setAdding(false); } }} />
            </form>
          : <button type="button" className="scene-add" disabled={busy !== null} onClick={() => setAdding(true)}>+ {t('studio.ask.sceneAdd')}</button>}
      </div>
      {ideasLeft.length > 0 && (
        <div className="scene-ideas" role="group" aria-labelledby="scene-ideas-label">
          <span id="scene-ideas-label" className="scene-ideas-label">{t('studio.ask.sceneIdeas')}</span>
          {ideasLeft.map((w) => <button key={w} type="button" className="idea-chip" disabled={busy !== null} onClick={() => setScenes((l) => addScene(l, w))}>{w}</button>)}
        </div>
      )}
      <div className="ask-panel-foot">
        <p className="ask-panel-note">{scenes.length < BOARD_MIN ? t('studio.ask.boardFew') : t('studio.ask.boardNote')}</p>
        <button ref={primeSend} type="button" className="ask-make" disabled={busy !== null || scenes.length < BOARD_MIN} aria-busy={busy === 'board'} onClick={makeBoard}>
          {busy === 'board' ? t('studio.start.opening') : t('studio.ask.boardMake')}
        </button>
      </div>
    </section>
  );

  const panel = card === 'board' ? boardPanel
    : card === 'someone' ? <SomeonePanel phone={phone} busy={busy !== null} onAsk={props.onAsk} onUpgrade={props.onUpgrade} upgradeLabel={props.upgradeLabel} primeRef={primeSend} />
      : describe;
  const todayBar = card === 'describe' && today && (
    <TodayBar view={today} busy={busy !== null} onHear={props.onHear} songKey={props.songKey}
      onMake={(w, picks) => { setWords(w); if (picks) setArabic({ on: true, picks }); setCard('describe'); requestAnimationFrame(() => field.current?.focus()); }} />
  );

  return (
    <div className={`start-page start-ask${phone ? ' start-phone' : ''}`}>
      {head}
      <main className="start-main ask-main" aria-labelledby="start-title">
        <h1 id="start-title">{t('studio.ask.title')}</h1>
        <p className="ask-lede">{t('studio.ask.lede')}</p>
        {cards}
        <div className="ask-panel-wrap" data-card={card}>{panel}</div>
        {problem}
        {todayBar}
        {props.freeLine && <p className="ask-note">{props.freeLine}</p>}
        {trash}
      </main>
    </div>
  );
}
