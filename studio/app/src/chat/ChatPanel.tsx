import { replyText } from './replyText';
import { boardIntent, type BoardIntent } from '../table/mount';
import { Wait } from './Wait';
import { getReplyStyle } from '../settings/replyStyle';
import { getRuntime } from '../runtime/client';
import { tableSounds } from '../table/store';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { VersionMeta } from '@shawarma/shared';
import type { EditorView } from '@codemirror/view';
import { applyMerge, defaultChoice, merge3, scopeLabel, type AnalysisReport, type AppAction, type ChatEvent, type Decision, type InspectReport, type Proposal, type Range, type SlashCommand } from '@shawarma/shared';
import {
  OfflineError, ServerError, StaleVersionError, trackHead, acceptProposal, chatStatus, getProject, getSettings, getVersion, postAnalysis, recordDecision, saveProject, stopChat, streamChat,
} from '../api';
import { clearLanded, endWriting, setCodeMinimal, showLanded, showWriting } from '../editor/review';
import { cardStatuses, fromStoredChat, LIMIT_CODES, liveFeelAt, quickActions, settleProposal, toolLine, upsertLive, usd, withdrawRefused, withCard, withFeel, withSound, withSteered, errorItem, type ChatLimit, type Item } from './chatModel';
import { FeelCard } from './FeelCard';
import { DiffCard, type CardFailure } from './DiffCard';
import { FriendCard } from '../friend/FriendCard';
import { useFriend } from '../friend/store';
import { followBottom } from './follow';
import { CheckFailedError, checkProblem } from './saveCheck';
import { trialAction } from '../account/billingApi';
import { freeLimitCard, freeRepliesLine, thinkDeeperHint } from '../account/billingCopy';
import './chat.css';
import { ReportProblem } from '../feedback/ReportProblem';
import { appCommand, steerChat, unsteerChat } from '../api';
import { SlashMenu } from './SlashMenu';
import { findCommand, inMenuOrder, slashMatches } from './slash';
import { ProjectMenu } from '../shell/Sidebar';
import { ArrowDownIcon, ArrowUpIcon, ShareIcon, StopIcon, useMedia, WaveIcon } from '../shell/PhoneShell';
import { shortQuery } from '../shell/phoneQuery';
import { FastWait } from './FastWait';
import { fastActive } from './fast';
import { useFastSound, type FastPlayer } from './useFastSound';
import { arrived, canUndo, isOffer, landsByItself, newProposals, replied, requestOf, toLand, waitClock, waitWords, type LandRule } from './land';
import { t } from '../i18n';
import { TOP_UPS, usd as price, type TopUpPack } from '../landing/proPrices';
import { changedAgo, freeChangesLine, keepsWelcome, welcomeIdeas } from './welcomeBack';
import { weekChip, weekOutLine, type WeekNow, type WeekPlace } from './weekIdea';
import { DEFAULT_CPS, readTempo } from '../editor/tempo';
import { track } from '../seo/track';
import { ShareLine } from './ShareLine';
import { chatAsk, type Ask } from './asks';
import { ArabicReply } from '../arabic/ArabicReply';
import type { ArabicPicks } from '@shawarma/shared';
import { AppAskCard, useAppAsk } from '../push/AppAsk';
import { appErrorText } from '../songs/pageError';
import { composing, isEnter } from '../shell/keys';

/** How often a message waiting for another song's reply tries again, and when it offers to stop that reply. */
const WAIT_RETRY_MS = 3000;
const TAKEOVER_OFFER_MS = 90_000;

/** A refusal replaces the reply that never started: no empty "Shawarma" label above it. */
const dropEmptyReply = (x: Item[]) => {
  const last = x.at(-1);
  return last?.kind === 'assistant' && !last.text && !last.tools.length && last.cost === undefined ? x.slice(0, -1) : x;
};

const NO_KEY_MESSAGE = 'Add your Anthropic API key in Settings'; // server's 400 when no key is stored
/** Send's shortcut as this keyboard writes it. */
const SEND_KEYS = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘⏎' : 'Ctrl ⏎';

/** How often a page that lost its reply asks the server whether it is finished. */
const PICK_UP_MS = 2000;
/**
 * The wait ended and the chat has no reply: it is read again this much later, this many times. During a deploy
 * the new server can say "not running" while the old one still writes the reply it was cut in.
 */
const PICK_UP_AGAIN_MS = 3000;
const PICK_UP_AGAIN = 2;

/**
 * A change that was kept by itself, for the one review bar (player/ChangeStrip.tsx): compare it by ear, undo it, or
 * ask for another. It is on offer from the moment it lands until it is undone or the next message goes out.
 */
export interface LandedChange {
  id: string;
  summary: string;
  /** What a compare is playing now: the version before, the new one, or neither. */
  previewing: 'proposal' | 'original' | null;
  /** The track as it was before the change: what Before plays. */
  beforeCode: string;
  before(): void;
  after(): void;
  stop(): void;
  /** Takes the change back out (a new version); the earlier version plays. */
  undo(): Promise<void>;
  /** Undo, then the same request again. */
  tryAnother(): Promise<void>;
  /** Another request can go out now (a plan limit or a missing key stops it). */
  canTryAnother: boolean;
  /** No "Try another" at all: the change answered no request (an offered version, kept by the person's tap). */
  noTryAnother?: boolean;
  busy: boolean;
  /** It landed during this visit (not found already kept or waiting in the stored chat): it plays as it lands. */
  fresh: boolean;
  /** Undoing it failed. */
  error?: string;
}

/**
 * A phone's chat (mock v3, then thumb first): the picture of the track's parts at its head, kept versions as cards,
 * and at the foot the ideas to tap, then the play bar (or the review bar) docked on the composer.
 */
export interface PhoneChat {
  /** The track's name, for the cards of its kept versions. */
  name: string;
  /** A card opens the track's sheet (player and parts). */
  onOpenTrack(): void;
  /** The place at the head of the chat where the picture of the parts is drawn (PlayerView `thumb`); keep it stable. */
  strip(el: HTMLElement | null): void;
  /** The review bar shows (a change landed): it is the next step, so no ideas then. */
  review: boolean;
}

/** How the welcome-back block ended: a tap in it, a message sent, or what the stored chat brought. */
export type WelcomeEnd = 'earlier-chat' | 'continue-open' | 'idea' | 'sent' | 'replying' | 'landed';

/**
 * The welcome-back block (chat/welcomeBack.ts): in the chat's place on the first open of a new day, for the track
 * the app opened (the last one worked on). The chat itself is one tap away.
 */
export interface WelcomeView {
  /** When the track last changed (its card's line). */
  updatedAt: string;
  playing: boolean;
  /** The card's button pauses (a phone: Play plays on from there) or stops. */
  pauses: boolean;
  onPlay(): void;
  onPause(): void;
  /** The card's Play while stopped (a phone lays the song runtime over it on WebKit, client.ts primeOver); keep it stable. */
  playButton?(el: HTMLButtonElement | null): void;
  /** "Make a new track": the question screen. */
  onNewTrack(): void;
  /** The block goes and the chat shows. */
  onEnd(why: WelcomeEnd): void;
}

/**
 * This week's idea (chat/weekIdea.ts): one chip on the welcome-back block, and only there in the chat. `onMake`
 * makes a new track from it (the question screen's path); `onOpen` opens the track already made from it.
 */
export interface WeekView { now: WeekNow; onMake(place: WeekPlace): void; onOpen(): void }

/** The messages already sent by themselves (autoSend), by id: a chat that is drawn again never sends one twice. */
const autoSentIds = new Set<number>();

export function ChatPanel(props: {
  projectId: string | null;
  /** The open project's name, shown at the top of the chat. */
  title: string;
  /** The title opens this track's menu (rename, pin, move, delete…); `close` shuts it. */
  titleMenu?(close: () => void): ReactNode;
  /** The top bar's right side (saved state, Share). */
  headTools?: ReactNode;
  /** Before the title (the Songs button while the sidebar is hidden). */
  leading?: ReactNode;
  /** The track is playing now (the share line waits until a kept change was heard: ShareLine.tsx). */
  playing: boolean;
  offline: boolean;
  onOffline(): void;
  onOnline(): void;
  currentCode: string;
  getCode(): string;
  getSelection(): Range;
  applyCode(code: string): void;
  /** The given code is now stored on the server as the project's current code. */
  onSaved(code: string): void;
  /** The code as last loaded from / saved to the server (null: nothing loaded). */
  getSavedCode(): string | null;
  /**
   * The person's unsaved edits from last time are on offer for this track (App's draft banner): no change is kept
   * by itself until they chose Restore or Discard. Keeping saves the track, and a save ends the offer: the edits
   * would be lost without a word.
   */
  holdLanding?: boolean;
  analyse(code: string, fromSec: number, toSec: number): Promise<AnalysisReport>;
  /** Plays code without touching the editor or saving (Preview, Play original). */
  play(code: string): Promise<void>;
  stopPlayback(): void;
  /** The editor's CodeMirror view: the reply is written into it, and a kept change's lines are marked in it. */
  getEditorView(): EditorView | null;
  /** Brings the Code tab forward (the reply is written into the editor). */
  onShowCode?(): void;
  /** Desktop, Code view: Shawarma's code is written into the editor as it comes; the chat keeps one line. */
  editsInEditor?: boolean;
  /** The Project the song is in (shown before the title, opens it). */
  project?: { name: string; onOpen(): void } | null;
  /** The change that just landed, for the one review bar (null when there is none). */
  onLandedChange?(c: LandedChange | null): void;
  /** This project's stored chat came in (or failed): what it brings is known from now. */
  onSettled?(projectId: string): void;
  /** Show code is off: the review bar is under the track (the card says where). */
  noEditor?: boolean;
  /** The latest check of the buffer: drives the section-aware quick actions. */
  report?: InspectReport | null;
  /** No API key is stored (and the server is not in fake AI mode): show the call-to-action, disable Send. */
  needsKey: boolean;
  onOpenSettings(): void;
  /** The server refused a chat because no key is stored. */
  onKeyMissing(): void;
  /** A sound picked in the Sounds tab, to mention in the message (a new id each pick). */
  pickedSound?: { code: string; id: number } | null;
  /** Words to put in the message box, ready to finish and send (the board's "Change this scene"; a new id each time). */
  draft?: { text: string; id: number } | null;
  /**
   * Hosted mode: no dollar amounts (the account menu shows the allowance), Think deeper only on plans that include it
   * (not during Pro's trial), "Start N-day free trial" on refusals that offer it ("Upgrade to Pro" with `trialUsed`,
   * from an account that has had the trial), on Free how many of this week's free changes are left (the counter under
   * the composer, always in view), and `limit`: a plan limit the billing status already reports, shown instead of the
   * composer. Free's own weekly limit is different: its card sits OVER the composer, which stays in view, switched
   * off, with the day the next changes come and two ways on (`onShare`, `onUpgrade`). `plan` names the plan (a change
   * clears a limit learnt from a refusal).
   */
  hosted?: { thinkDeeper: boolean; deepByDefault?: boolean; trialDays: number; freeReplies?: { total: number; left: number; renewsAt?: string }; limit?: ChatLimit | null; plan?: string; upgradeLabel?: string; trialUsed?: boolean; canTopUp?: boolean };
  onUpgrade?(): void;
  /** Share the open track (the first way on from Free's weekly limit card). */
  onShare?(): void;
  /** Paid Pro out of allowance: buy a pack; `pending` is the message waiting in the composer (sent again once paid). */
  onTopUp?(pack: TopUpPack, pending: string): void;
  /**
   * A message to send by itself once (after a top-up, or the request that made this track): `id` changes for each
   * new one. With `projectId`, only in that track's chat.
   */
  autoSend?: { id: number; text: string; projectId?: string; intent?: BoardIntent; /** When the person asked (the tap on an idea), for the time to first sound. */ at?: number; /** Arabic mode's picks go with it */ arabic?: ArabicPicks } | null;
  /** This week's idea, for the welcome-back block (null: none to show). */
  week?: WeekView | null;
  /** The open track is this week's track: the quiet line at the chat's end ("Next idea on Monday, November 16."). */
  weekNote?: string | null;
  /** First sound fast (chat/useFastSound.ts): the player's bar-line swap. Without it replies play only at their end. */
  fast?: FastPlayer;
  /**
   * The message sent by itself got no reply to read: it failed or was refused (`why`: the words shown), with no
   * change and not a word written. Not called for a reply in words (it stays in the chat, as any reply), when the
   * reply was stopped by the person, when the page lost it (the server still finishes it), or when the track on
   * screen changed meanwhile.
   */
  onAutoSendNothing?(sent: { id: number; text: string; projectId?: string }, why: { message: string; canUpgrade: boolean }): void;
  /** After each chat turn (hosted: refresh the allowance). */
  onTurnEnd?(): void;
  /** The slash commands the server offers (GET /api/commands); none: no menu. */
  commands?: SlashCommand[];
  /** Runs an app command's action (export, save, play, tempo); resolves to what happened, in words. */
  onAppAction?(a: AppAction): Promise<string>;
  /** A phone: replies as plain text, the track and its kept versions as cards, no code. */
  phone?: PhoneChat;
  /** Docked on the composer, above it (a phone's play bar, or its review bar, ChangeStrip). */
  dock?: ReactNode;
  /**
   * A card over the chat box that asks the person something about their account. The chat box stays usable under it;
   * on a phone the change ideas make room for it.
   */
  ask?: ReactNode;
  /**
   * Which card that asks for a decision shows now (chat/asks.ts: never two at once; limit > test ask > friend's
   * version > share line). The app draws the friend's Before / Theirs compare only while the friend's card is the one.
   */
  onAsk?(ask: Ask | null): void;
  /** The newest version the app saved outside the chat (Save, a tap in the player): the numbers count it. */
  ownVersion?: VersionMeta | null;
  /** The track's newest version number (null: none yet), as the chat learns it. */
  onVersion?(n: number | null): void;
  /** The welcome-back block shows in place of this track's chat (null: the chat). */
  welcome?: WelcomeView | null;
  /** This track is the person's copy of a ready track: its name; the empty chat says so. */
  copyOf?: string | null;
  /**
   * The page was opened by a come-back mail's button for this offered version (its proposal id): it plays as a
   * preview once the chat is in. Nothing is saved: only "Keep this version" on its card saves it.
   */
  previewOffer?: string | null;
}) {
  const [items, setItems] = useState<Item[]>([]);
  // the change that landed (kept by itself) and is on offer in the review bar, with the code it replaced
  const [landed, setLanded] = useState<{ id: string; beforeCode: string } | null>(null);
  // first sound fast: a starter and the reply's parts play before the reply ends (useFastSound.ts)
  const fast = useFastSound({ player: props.fast, stop: () => props.stopPlayback(), record: Boolean(props.hosted) });
  // changes this page has tried to keep (once each: a failed keep is shown, not tried in a loop)
  const landing = useRef(new Set<string>());
  // the change undone in this visit, and the version that plays again (its line says so)
  const [undone, setUndone] = useState<{ id: string; n: number | null } | null>(null);
  // the wait for a reply: when it began, and the edits the server has named so far
  const [waitSince, setWaitSince] = useState(() => Date.now());
  const [waitSummary, setWaitSummary] = useState<string[]>([]);
  // the page lost the reply's stream (or came back to a reply still running): it waits for the server to finish it
  const [pickingUp, setPickingUp] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [decisions, setDecisions] = useState<Map<string, Decision>>(new Map());
  const [input, setInput] = useState('');
  // the "/" menu: what the typed name could be, the highlighted one, and Esc until the text changes
  const commands = props.commands ?? [];
  const [menuAt, setMenuAt] = useState(0);
  const [menuClosed, setMenuClosed] = useState<string | null>(null);
  const matches = useMemo(() => { const m = slashMatches(input, commands); return m && inMenuOrder(m); }, [input, commands]);
  const menuOpen = Boolean(matches && commands.length && menuClosed !== input);
  const typedCommand = !matches ? findCommand(input, commands) : null;
  useEffect(() => setMenuAt(0), [input]);
  // ideas the last reply offered (/ideas): they replace the usual suggestions until the next message
  const [offered, setOffered] = useState<string[]>([]);
  // Studio starts with Careful mode on (it can be switched off)
  const [deep, setDeep] = useState(Boolean(props.hosted?.deepByDefault));
  useEffect(() => { if (props.hosted?.deepByDefault) setDeep(true); }, [props.hosted?.deepByDefault]);
  const deepLocked = Boolean(props.hosted && !props.hosted.thinkDeeper);
  // a plan limit learnt from a refused message; the billing status's own limit wins
  const [refused, setRefused] = useState<ChatLimit | null>(null);
  // (also when the count of free changes left moves: the status has news, e.g. the new week's 5 are there)
  useEffect(() => setRefused(null), [props.hosted?.plan, props.hosted?.freeReplies?.left]);
  const limit = props.hosted ? props.hosted.limit ?? refused : null;
  // Free's weekly free changes. A refusal that says they are used is believed before the status catches up
  const freeNow = props.hosted?.freeReplies
    ? { plan: 'free' as const, freeReplies: limit?.code === 'pro_required' ? { ...props.hosted.freeReplies, left: 0 } : props.hosted.freeReplies }
    : null;
  const freeLine = freeRepliesLine(freeNow);
  // the week's free changes are used: the card over the composer, and the composer switched off under it
  const freeCard = limit?.code === 'pro_required' ? freeLimitCard(freeNow) : null;
  // a message waiting for a top-up goes out by itself once the allowance is back
  const autoSent = useRef<number | null>(null);
  const upgradeLabel = props.hosted?.upgradeLabel ?? trialAction(props.hosted?.trialDays ?? 7);
  const [deepHint, setDeepHint] = useState(false);
  const [useSel, setUseSel] = useState(false);
  const [busy, setBusy] = useState(false);
  // messages typed while a reply runs (like Claude Code): shown in grey, added to that reply (read at its next
  // step, then shown where they were read), and any it did not read are sent next, together, in order
  const [queued, setQueued] = useState<{ id: string; text: string }[]>([]);
  const queuedRef = useRef(queued);
  queuedRef.current = queued;
  /** The last reply ended with an error or a limit: what was queued goes back into the box instead of out. */
  const lastTurnFailed = useRef(false);
  const [stopping, setStopping] = useState(false);
  // the proposal being written into the editor right now (editsInEditor), and the code it started from
  const [reviewing, setReviewing] = useState<{ id: string; original: string } | null>(null);
  const [titleOpen, setTitleOpen] = useState(false);
  const writingFor = useRef<{ id: string; original: string } | null>(null);
  // the project whose stored chat is on screen (a message sent before it loads would be drawn over)
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  // the project whose stored chat came in or failed: a phone paints its chat only then, all at once
  const [settledFor, setSettledFor] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<{ id: string; which: 'proposal' | 'original' } | null>(null);
  // playback stopped some other way (Cmd+., a section widget): the card's preview is over too
  useEffect(() => getRuntime().on('stopped', () => setPreviewing(null)), []);
  const picked = props.pickedSound;
  const pickedSeen = useRef(picked?.id);   // a remount must not re-add the last pick
  useEffect(() => {
    if (!picked || picked.id === pickedSeen.current) return;
    pickedSeen.current = picked.id;
    setInput((d) => withSound(d, picked.code));
  }, [picked]);
  const draftSeen = useRef(props.draft?.id);
  useEffect(() => {
    if (!props.draft || props.draft.id === draftSeen.current) return;
    draftSeen.current = props.draft.id;
    setInput(props.draft.text);
    requestAnimationFrame(() => { const el = document.querySelector<HTMLTextAreaElement>('.composer textarea'); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); });
  }, [props.draft]);
  const [acting, setActing] = useState<string | null>(null);   // a card whose accept/revert is running
  const [failures, setFailures] = useState<Map<string, CardFailure>>(new Map());
  const [cost, setCost] = useState<{ last?: number; today?: number }>({});
  const abort = useRef<AbortController | null>(null);
  const projectId = props.projectId;
  const latest = useRef(props);
  latest.current = props;

  // the track's versions (their numbers name the kept cards on a phone)
  const [versions, setVersions] = useState<VersionMeta[]>([]);
  const versionNo = (id?: string) => { const i = id ? versions.findIndex((v) => v.id === id) : -1; return i < 0 ? null : versions[i].n ?? i + 1; };
  useEffect(() => { props.onVersion?.(versions.length ? versions.at(-1)!.n ?? versions.length : null); }, [versions]);
  useEffect(() => { const v = props.ownVersion; if (v) setVersions((x) => (x.some((o) => o.id === v.id) ? x : [...x, v])); }, [props.ownVersion]);
  // proposals that came in a reply during this visit (a phone plays those as they arrive, never one from the stored chat)
  const fresh = useRef(new Set<string>());
  // proposals this page saw arrive (down the stream, or picked up after waiting for the reply): kept by themselves,
  // where one only found in the stored chat must pass the rule in land.ts (landsByItself)
  const arrivedHere = useRef(new Set<string>());
  const landRule = (v: readonly VersionMeta[]): LandRule => ({ arrivedHere: arrivedHere.current, newestVersionAt: v.at(-1)?.createdAt ?? null });
  /** Shows a track's stored chat as read from the server. */
  const showChat = (p: Awaited<ReturnType<typeof getProject>>) => {
    const { items: list, decisions: d } = fromStoredChat(p.chat);
    setItems(list);
    setDecisions(d);
    setVersions(p.versions);
    return { items: list, decisions: d, versions: p.versions, replying: p.replying ?? null };
  };
  const loadChat = (id: string, keep = () => true, track = false) => getProject(id).then((p) => {
    if (!keep()) return null;
    if (track) trackHead(id, p.versions);   // the project as opened: the base of the next save
    return showChat(p);
  });
  // load the chat history on mount / project switch
  useEffect(() => {
    setItems([]); setDecisions(new Map()); setFailures(new Map()); setPreviewing(null); setQueued([]); setVersions([]);
    // a reply still running for the song left keeps running there; this song's chat starts free
    abort.current = null; setBusy(false); setStopping(false);
    follow.pin();
    setCost((c) => ({ today: c.today }));
    const view = latest.current.getEditorView();
    if (view) { endWriting(view); clearLanded(view); }
    writingFor.current = null;
    setReviewing(null);
    setLanded(null); setUndone(null); setPickingUp(false); landing.current.clear();
    fast.reset();
    if (!projectId) return;
    let cancelled = false;
    setLoadedFor(null);
    loadChat(projectId, () => !cancelled, true)
      .then(async (got) => {
        if (cancelled) return;
        setLoadedFor(projectId);
        // a reply is still running for this track (the page was reloaded, or left, mid-reply): wait for it here
        if (got?.replying) { endWelcome('replying'); void comeBack(projectId, got.replying.elapsedMs, got.items); return; }
        // A finished change found waiting (the reply ended while the page was away) is kept before the chat counts
        // as settled: its review bar is there from the first paint, not docked a moment later (the composer and
        // the player's rows would jump)
        // (not while unsaved edits are on offer: the effect below keeps it after Restore or Discard)
        const statuses = got ? cardStatuses(got.items, got.decisions) : null;
        // A change that waits for the person's own yes (an offered version, the come-back mail's: its card has "Keep this
        // version"): the chat shows it, never the welcome-back block over it
        if (got && statuses && toLand(got.items, statuses) && !keepsWelcome({ replying: false, changeWaiting: true })) endWelcome('landed');
        // the mail's button asked for the offered version: it plays as a preview (not where sound still waits for a
        // tap: the card's own Play starts it). Nothing is saved
        const asked = got && statuses ? got.items.find((it) => it.kind === 'proposal' && it.proposal.id === latest.current.previewOffer && isOffer(it) && statuses.get(it.proposal.id) === 'pending') : undefined;
        if (asked?.kind === 'proposal' && !getRuntime().soundNeedsTap()) playOffer(asked.proposal);
        const p = got && statuses && props.getSavedCode() !== null && !latest.current.holdLanding ? toLand(got.items, statuses, landRule(got.versions)) : null;
        if (!p || landing.current.has(p.id)) return;
        landing.current.add(p.id);
        await land(p).catch(() => {});
      }, (e) => { if (e instanceof OfflineError) props.onOffline(); })
      .finally(() => { if (!cancelled) { setSettledFor(projectId); props.onSettled?.(projectId); } });
    return () => { cancelled = true; };
  }, [projectId]);
  /** The welcome-back block goes (the chat shows); a tap in it is counted, by its kind only. */
  const endWelcome = (why: WelcomeEnd) => {
    const w = latest.current.welcome;
    if (!w) return;
    if (why === 'earlier-chat' || why === 'continue-open' || why === 'idea') track('welcome-tap', { kind: why });
    w.onEnd(why);
  };
  // today's spend, until the next reply reports it
  useEffect(() => { getSettings().then((s) => setCost((c) => ({ ...c, today: c.today ?? s.spentTodayUsd }))).catch(() => {}); }, []);

  // keep the newest message in view by scrolling the message list itself, never the page, and only while
  // the reader is at the bottom: scrolled up mid-reply (to read a listening card), the list stays put
  const list = useRef<HTMLDivElement>(null);
  const follow = useMemo(followBottom, []);
  const keepNewest = () => { const el = list.current; if (el) follow.follow(el); };
  useLayoutEffect(keepNewest, [items, busy]);
  // a list that had no height (hidden, or laid out before its fonts) cannot be scrolled: it is followed again as soon
  // as its box changes (shown, the keyboard, a docked change) and once the fonts are in, so a chat always opens at
  // its newest message (a phone's chat used to open at the oldest: it was filled while hidden)
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const ro = new ResizeObserver(keepNewest);
    ro.observe(el);
    void document.fonts?.ready.then(keepNewest);
    return () => ro.disconnect();
  }, []);
  // scrolled up from the newest: a round ↓ brings it back (a phone)
  const [away, setAway] = useState(false);

  // the editor selection the next message would be limited to (refreshed when the composer is used)
  const [sel, setSel] = useState<{ range: Range; label: string }>({ range: { from: 0, to: 0 }, label: '' });
  const readSelection = () => {
    const range = props.getSelection();
    const label = range.to > range.from ? scopeLabel(props.getCode(), range) : '';
    // the same selection keeps the same state: a new object each time re-rendered the whole chat on every click in the
    // change box
    setSel((s) => (s.range.from === range.from && s.range.to === range.to && s.label === label ? s : { range, label }));
  };


  const statuses = useMemo(() => cardStatuses(items, decisions), [items, decisions]);
  // the wait for another song's reply (send): a click on "Stop it and send this" sends at once with takeover
  const takeOver = useRef(false);
  const takeOverNow = useRef<() => void>(() => {});
  // the finished change nobody decided on: it is kept by itself (the effect below), when the rule lets it
  const waitingToLand = useMemo(() => toLand(items, statuses), [items, statuses]);
  /** An undecided change from the stored chat that is not kept by itself (made before this release, partial, or older than the last save). */
  const staysOpen = (it: Extract<Item, { kind: 'proposal' }>) => statuses.get(it.proposal.id) === 'pending' && !landsByItself(it, landRule(versions));
  const landedProposal = useMemo(() => {
    if (!landed || statuses.get(landed.id) !== 'accepted') return null;
    const it = items.find((x) => x.kind === 'proposal' && x.proposal.id === landed.id);
    return it?.kind === 'proposal' ? it.proposal : null;
  }, [items, statuses, landed]);
  const shownChange = useRef<LandedChange | null>(null);
  // before the paint: a phone docks the bar on the composer, so a later dock would push the composer up in sight
  useLayoutEffect(() => {
    const p = landedProposal;
    if (!props.onLandedChange) return;
    if (!p || !landed) { if (shownChange.current) { shownChange.current = null; props.onLandedChange(null); } return; }
    const change: LandedChange = {
      id: p.id,
      summary: p.summary.join('; ') || t('chat.fallbackSummary'),
      previewing: previewing?.id === p.id ? previewing.which : null,
      beforeCode: landed.beforeCode,
      before: () => preview(p.id, landed.beforeCode, 'original'),
      // as it lands, a reply whose parts already play goes on with no jump (useFastSound.ts); else it plays as always
      after: () => { if (fast.after(p.id)) setPreviewing({ id: p.id, which: 'proposal' }); else preview(p.id, props.getCode(), 'proposal'); },
      stop: stopPreview,
      undo: () => undo(p).then(() => {}),
      tryAnother: () => tryAnother(p),
      canTryAnother: !offeredIds.current.has(p.id) && !limit && !props.needsKey && !busy,
      // an offered version answered no request of the person's: there is nothing to ask again
      ...(offeredIds.current.has(p.id) ? { noTryAnother: true } : {}),
      busy: acting !== null,
      fresh: fresh.current.has(p.id),
      ...(failures.get(p.id)?.error ? { error: failures.get(p.id)!.error } : {}),
    };
    shownChange.current = change;
    props.onLandedChange(change);
    // `limit` only as yes or no: the billing status hands a new limit object on every draw of the app, and this
    // effect answers with new state for the app. With the object here, the last free change landing at the moment
    // the limit arrived made the two draw each other without end, and the app stopped ("Maximum update depth")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [landedProposal, landed, previewing, acting, failures, Boolean(limit), props.needsKey, busy]);
  const setFailure = (id: string, f: CardFailure | null) => setFailures((m) => {
    const n = new Map(m);
    if (f) n.set(id, f); else n.delete(id);
    return n;
  });
  const decide = (d: Decision) => setDecisions((m) => new Map(m).set(d.proposalId, d));

  // ---- chat turn ------------------------------------------------------------------------------------

  /** While a reply runs: the message waits in grey and is handed to that reply (POST .../chat/steer). */
  const queue = (text: string) => {
    if (!projectId || !text.trim()) return;
    const q = { id: `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, text: text.trim() };
    setQueued((x) => [...x, q]);
    setInput('');
    follow.pin();
    void steerChat(projectId, q).catch(() => {});   // not taken: it is sent next, after this reply
  };
  /** Edit (back into the box, ahead of what is there) or Remove a waiting message, before the reply reads it. */
  const takeBack = (id: string, edit: boolean) => {
    const q = queuedRef.current.find((x) => x.id === id);
    if (!q || !projectId) return;
    setQueued((x) => x.filter((y) => y.id !== id));
    if (edit) setInput((v) => (v.trim() ? `${q.text}\n${v}` : q.text));
    void unsteerChat(projectId, id).catch(() => {});
  };
  // the reply ended: what it did not read goes out next as one message (or back into the box after an error)
  useEffect(() => {
    if (busy || !queued.length || !projectId) return;
    const text = queued.map((q) => q.text).join('\n');
    setQueued([]);
    if (lastTurnFailed.current || limit) { setInput((v) => (v.trim() ? `${text}\n${v}` : text)); return; }
    void send(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, queued.length, projectId]);

  // `arabic`: Arabic mode's picks go with the request (the first request from the question screen, or a tap on its card)
  const send = async (text = input, auto: { id: number; text: string; projectId?: string; intent?: BoardIntent; at?: number; arabic?: ArabicPicks } | null = null, arabic: ArabicPicks | null = auto?.arabic ?? null) => {
    if (!projectId || !text.trim()) return;
    if (busy) { queue(text); return; }
    endWelcome('sent');   // a message goes out: the chat shows it
    lastTurnFailed.current = false;
    setOffered([]);
    // an app command (/export, /save…) runs in the editor: the server only turns its words into the action
    const cmd = findCommand(text, commands);
    if (cmd?.runs === 'app') {
      setInput('');
      try {
        const said = await props.onAppAction?.(await appCommand(text.trim()));
        if (said) {
          follow.pin();
          setItems((x) => [...x, { kind: 'user', text: text.trim(), selection: null, fresh: true }, { kind: 'assistant', text: said, tools: [] }]);
        }
      } catch (e) {
        setInput(text);
        setItems((x) => [...x, { kind: 'error', text: appErrorText(e), own: true }]);
      }
      return;
    }
    // app commands need no key and no allowance; everything else does
    if (props.needsKey || limit) return;
    const code = props.getCode();
    const range = props.getSelection();
    if (useSel && !(range.to > range.from)) {
      setItems((x) => [...x, { kind: 'error', text: t('chat.selectFirst') }]);
      return;
    }
    const selection = useSel ? range : null;
    const scope = selection ? scopeLabel(code, selection) : undefined;
    follow.pin();
    // the next request goes out: the review bar of the change before it goes (that change stays kept)
    dismissLanded();
    const itemsBefore = itemsRef.current;
    setItems((x) => [...x, { kind: 'user', text, selection, ...(scope ? { scope } : {}), fresh: true }, { kind: 'assistant', text: '', tools: [] }]);
    setInput('');
    setBusy(true);
    setStopping(false);
    setWaitSince(Date.now());
    setWaitSummary([]);
    const ac = new AbortController();
    abort.current = ac;
    // first sound fast: a new track's first request (from the question) asks for a starter; steps when they can sound
    const fastAsk = fast.begin({ sentAt: auto?.at ?? Date.now(), newTrack: Boolean(auto?.projectId) && !itemsBefore.some((it) => it.kind === 'user'), before: code });
    // the reply's end came down the stream: without it the stream was lost, and the server still finishes the reply
    let gotDone = false;
    // the finished change of this reply, when the editor shows it being written (it stays there until it is kept)
    let finished: string | null = null;
    /** A plan limit: the card replaces the composer, and a message that got no reply goes back into it. */
    // for a message sent by itself (auto): why its reply made nothing, and whether we know that it made nothing
    let why: { message: string; canUpgrade: boolean } | null = null;
    let unsure = false;
    let wrote = false;   // the reply said something: it is worth reading, whatever came after
    const refuse = (l: ChatLimit) => {
      lastTurnFailed.current = true;
      why = { message: l.message, canUpgrade: Boolean(l.canUpgrade) };
      setRefused(l);
      setItems((x) => withdrawRefused(x).items);
      if (!started) setInput(text);
    };
    let started = false;
    // the person may switch songs while this reply runs: it keeps running on the server (its song's chat shows it when
    // they come back), but nothing of it lands in the song now on screen
    const forSong = projectId;
    const here = () => latest.current.projectId === forSong;
    const patchAssistant = (f: (a: Extract<Item, { kind: 'assistant' }>) => void) => here() &&
      setItems((x) => {
        const copy = [...x];
        for (let i = copy.length - 1; i >= 0; i--) if (copy[i].kind === 'assistant') { const a = { ...(copy[i] as Extract<Item, { kind: 'assistant' }>) }; f(a); copy[i] = a; break; }
        return copy;
      });
    const onEvent = async (e: ChatEvent) => {
      if (!here() && e.type !== 'analysis_request') return;
      if (e.type === 'starter' || e.type === 'step') { fast.onEvent(e, () => writingFor.current?.original ?? latest.current.getCode()); return; }
      if (e.type === 'text' || e.type === 'tool' || e.type === 'proposal_partial' || e.type === 'proposal') started = true;
      if (e.type === 'text' && e.delta.trim()) wrote = true;
      if (e.type === 'text') patchAssistant((a) => { a.text += e.delta; });
      else if (e.type === 'tool') {
        const line = toolLine(e.name, e.summary);
        if (line) patchAssistant((a) => { a.tools = [...a.tools, { text: line, detail: `${e.name}: ${e.summary}` }]; });
      } else if (e.type === 'proposal_partial') {
        const { type: _, ...p } = e;
        setItems((x) => upsertLive(x, p));
        setWaitSummary(p.summary);
        writeIntoEditor(p);
      } else if (e.type === 'proposal') {
        const { type: _, ...p } = e;
        fresh.current.add(p.id);
        arrivedHere.current.add(p.id);
        finished = p.id;
        setItems((x) => settleProposal(x, p));   // kept by itself once the reply has ended (the effect on waitingToLand)
      } else if (e.type === 'done') {
        gotDone = true;
        if (e.stopped) unsure = true;
        patchAssistant((a) => { a.cost = e.costUsd; if (e.stopped) a.stopped = true; });
        setCost({ last: e.costUsd, today: e.spentTodayUsd });
      } else if (e.type === 'steered') {
        const read = queuedRef.current.filter((q) => e.ids.includes(q.id));
        setQueued((x) => x.filter((q) => !e.ids.includes(q.id)));
        setItems((x) => withSteered(x, read.map((q) => q.text)));
      } else if (e.type === 'error') {
        lastTurnFailed.current = true;
        why = { message: e.message, canUpgrade: Boolean(e.canUpgrade) };   // raw-ok: the server's sentence (a stream event)
        // hosted limit codes mid-turn (allowance, pro_required, global_cap, trial_cap, taste_cap) are plain sentences already;
        // canUpgrade adds the trial / upgrade button
        if (e.code && LIMIT_CODES.has(e.code)) refuse({ code: e.code, message: e.message, canUpgrade: Boolean(e.canUpgrade) });   // raw-ok: the server's sentence (a stream event)
        else if (e.code && e.code !== 'auth') {
          const upgrade = Boolean(e.canUpgrade) && Boolean(props.onUpgrade);
          setItems((x) => [...dropEmptyReply(x), { kind: 'error', text: e.message, ...(upgrade ? { upgrade: true } : {}) }]);   // raw-ok: the server's sentence (a stream event)
        } else setItems((x) => [...x, errorItem(e.message, e.code === 'auth')]);   // raw-ok: the server's sentence (a stream event)
      }
      else if (e.type === 'card') setItems((x) => withCard(x, { svg: e.svg, alt: e.alt }));
      else if (e.type === 'feel') { const { type: _type, ...feel } = e; setItems((x) => withFeel(x, feel)); track('feel-card-shown', { where: 'chat' }); }
      else if (e.type === 'chips') setOffered(e.items);
      else if (e.type === 'arabic') setItems((x) => [...x, { kind: 'arabic', card: e.card, fresh: true }]);
      else if (e.type === 'analysis_request') {
        let report: AnalysisReport | { error: string };
        try { report = await props.analyse(e.code, e.fromSec, e.toSec); }
        catch (err) { report = { error: (err as Error).message }; }   // raw-ok: sent to the server's analysis, not shown
        try { await postAnalysis(e.requestId, report); }
        catch (err) {
          setItems((x) => [...x, { kind: 'error', text: t('chat.analysisFailed', { error: appErrorText(err) }) }]);
          // the report itself was rejected: tell the waiting turn now instead of letting it time out
          if (!('error' in report) && !(err instanceof OfflineError)) {
            await postAnalysis(e.requestId, { error: `analysis rejected by the server: ${(err as Error).message}` }).catch(() => {});   // raw-ok: sent to the server, not shown
          }
        }
      }
    };
    try {
      // Shawarma still working in another song: this message waits its turn (never cuts that reply off), and after
      // a while the wait offers to stop that reply instead (takeOver)
      const waitedSince = Date.now();
      takeOver.current = false;
      for (;;) {
        try {
          await streamChat(projectId, { code, selection, message: text, deep: deep && !deepLocked, style: getReplyStyle(), ...boardIntent(code, auto?.intent), ...(scope ? { scope } : {}), ...(takeOver.current ? { takeover: true } : {}), ...fastAsk, ...(arabic ? { arabic } : {}) }, (e) => void onEvent(e), ac.signal);
          if (!gotDone && !ac.signal.aborted) throw new Error('the reply was cut');
          break;
        } catch (err) {
          if (!(err instanceof ServerError && err.code === 'other_song_busy')) throw err;
          const song = err.song ?? t('chat.anotherTrack');
          patchAssistant((a) => { a.waitingFor = song; a.canTakeOver = Date.now() - waitedSince > TAKEOVER_OFFER_MS; });
          await new Promise<void>((resolve, reject) => {
            const t = setTimeout(resolve, WAIT_RETRY_MS);
            takeOverNow.current = () => { clearTimeout(t); resolve(); };
            ac.signal.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('stopped'), { name: 'AbortError' })); }, { once: true });
          });
        }
      }
      patchAssistant((a) => { delete a.waitingFor; delete a.canTakeOver; });
      props.onOnline();
    } catch (err) {
      if (!here()) return;   // the song changed meanwhile: its failure is shown in its own chat
      // The stream was lost before the reply's end (the phone slept, the connection dropped, or the request never
      // got an answer): the server finishes the reply all the same. The page waits for it and reads the chat; a
      // message that never arrived goes back into the box (pickUp).
      const lost = (err as Error).name !== 'AbortError' && !gotDone && !(err instanceof ServerError);
      if (lost || (err as Error).name === 'AbortError' || err instanceof OfflineError) unsure = true;
      else why = { message: appErrorText(err), canUpgrade: err instanceof ServerError && Boolean(err.canUpgrade) };
      if (lost) {
        if (err instanceof OfflineError) props.onOffline();
        await pickUp(forSong, ac.signal, { fresh: true, before: itemsBefore, sent: { text } });
        if (!here()) return;
      } else if ((err as Error).name !== 'AbortError') lastTurnFailed.current = true;
      if (lost) { /* the chat now shows what the server has */ }
      else if ((err as Error).name === 'AbortError') {
        // stopped from this page without the server's help: what it kept (a partial proposal) is in the chat log
        setTimeout(() => { if (projectId === latest.current.projectId) loadChat(projectId).catch(() => {}); }, 800);
      } else if (err instanceof OfflineError) {
        props.onOffline();
        setItems((x) => x.filter((it, i) => !(i === x.length - 1 && it.kind === 'assistant' && !it.text && !it.tools.length)));
      } else {
        if ((err as ServerError).code === 'no_key' || (err as Error).message === NO_KEY_MESSAGE) props.onKeyMissing();   // raw-ok: a comparison
        // hosted refusals (Free's free replies used, allowance, Think deeper, the global, trial and free-reply caps) are already plain sentences
        if (err instanceof ServerError && err.code && LIMIT_CODES.has(err.code)) refuse({ code: err.code, message: err.message, canUpgrade: Boolean(err.canUpgrade) });   // raw-ok: the server's sentence (it has a code)
        else if (err instanceof ServerError && err.code && err.status !== 500) {
          const upgrade = err.canUpgrade && Boolean(props.onUpgrade);
          // a slash command missing its words ('command'): the person's slip, and the words go back to finish
          const own = err.code === 'command';
          if (own) { setItems((x) => withdrawRefused(x).items); setInput(text); }
          setItems((x) => [...dropEmptyReply(x), { kind: 'error', text: err.message, ...(upgrade ? { upgrade: true } : {}), ...(own ? { own: true } : {}) }]);   // raw-ok: the server's sentence (it has a code)
        } else setItems((x) => [...x, errorItem(appErrorText(err))]);
        props.onOnline();   // the server answered, so it is reachable
      }
    }
    if (!here()) return;   // the song changed meanwhile: its own chat state was reset on the switch
    fast.turnEnded(finished);
    props.onTurnEnd?.();
    // a finished change stays in the editor as written until it is kept (land); anything else gives the code back
    if (!finished || writingFor.current?.id !== finished) stopWriting();
    // a turn that never got to stream anything leaves no empty reply behind, and a stream cut short leaves
    // no half-written proposal (the server keeps what it finished; it shows on the next load)
    setItems((x) => x.filter((it, i) => !(i === x.length - 1 && it.kind === 'assistant' && !it.text && !it.tools.length && it.cost === undefined)
      && !(it.kind === 'proposal' && it.live)));
    abort.current = null;
    setBusy(false);
    setStopping(false);
    const failed = why as { message: string; canUpgrade: boolean } | null;
    if (auto && failed && !finished && !unsure && !wrote) props.onAutoSendNothing?.(auto, failed);
  };

  /**
   * The page lost the reply (the phone slept, the connection dropped, the page was reloaded mid-reply): the server
   * finishes it all the same. Wait until it has (asking every 2 s; the clock follows the server's), then read the
   * chat: the finished change is there and lands like any other. `sent`: the message this page sent; when the server
   * never got it, it goes back into the box.
   */
  const pickUp = async (id: string, signal: AbortSignal, o: { fresh: boolean; before: Item[]; sent?: { text: string } }) => {
    const there = () => latest.current.projectId === id;
    setPickingUp(true);
    const before = o.before;
    const pause = (ms: number) => new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    while (!signal.aborted && there()) {
      try {
        const st = await chatStatus(id);
        latest.current.onOnline();
        if (!st.running) break;
        setWaitSince(Date.now() - st.elapsedMs);
      } catch (e) {
        if (!(e instanceof OfflineError)) break;   // a server without this answer (mid-deploy): read the chat as it is
        latest.current.onOffline();
      }
      await pause(PICK_UP_MS);
    }
    if (!there()) return;
    try {
      let stored = await getProject(id);
      // nothing new: the reply may still be on its way into the chat (a deploy: see PICK_UP_AGAIN_MS). The wait
      // stays as it is meanwhile
      for (let again = 0; again < PICK_UP_AGAIN && !replied(before, fromStoredChat(stored.chat).items) && !signal.aborted && there(); again++) {
        await pause(PICK_UP_AGAIN_MS);
        if (signal.aborted || !there()) break;
        stored = await getProject(id);
      }
      const got = there() ? showChat(stored) : null;
      if (got) for (const pid of newProposals(before, got.items)) { arrivedHere.current.add(pid); if (o.fresh) fresh.current.add(pid); }
      if (got && o.sent && !arrived(before, got.items)) {
        lastTurnFailed.current = true;
        setInput((v) => (v.trim() ? v : o.sent!.text));
      }
    } catch (e) {
      if (e instanceof OfflineError) latest.current.onOffline();
    }
    if (there()) setPickingUp(false);
  };
  /** The page opened while a reply for this track was still running: the chat waits for it, with the clock. */
  const comeBack = async (id: string, elapsedMs: number, stored: Item[]) => {
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    setStopping(false);
    setWaitSince(Date.now() - elapsedMs);
    setWaitSummary([]);
    setItems((x) => [...x, { kind: 'assistant', text: '', tools: [] }]);
    await pickUp(id, ac.signal, { fresh: false, before: stored });
    if (latest.current.projectId !== id || abort.current !== ac) return;
    latest.current.onTurnEnd?.();
    abort.current = null;
    setBusy(false);
    setStopping(false);
  };

  /** Stop: the server ends the turn and still sends the edits so far; if it can't be reached, drop the stream. */
  const stop = async () => {
    if (!busy || !projectId || stopping) return;
    setStopping(true);
    try {
      const r = await stopChat(projectId);
      if (!r.stopped) abort.current?.abort();
    } catch {
      abort.current?.abort();
    }
  };

  // ---- accepting, rejecting, reverting ----------------------------------------------------------------

  /** Writes the user's unsaved edits as their own version first, so Claude's version holds only Claude's change. */
  const saveOwnEdits = async (pre: string, message: string) => {
    const saved = props.getSavedCode();
    if (!projectId || saved === null || pre === saved) return;
    await saveProject(projectId, pre, message);
    props.onSaved(pre);
  };

  /** Shows `code` in the editor with the smallest edit (no jump of the cursor or scroll). */
  const show = (code: string) => {
    const view = props.getEditorView();
    if (view) setCodeMinimal(view, code); else props.applyCode(code);
  };

  /** Keeps a change: checks that it plays, saves the person's own unsaved edits first, then the change as a version. */
  const accept = async (p: Proposal, code: string, pre: string, taken: number, total: number): Promise<boolean> => {
    if (!projectId) return false;
    setActing(p.id);
    setFailure(p.id, null);
    try {
      const problem = await checkProblem(code);
      if (problem) throw new CheckFailedError(problem);
      await saveOwnEdits(pre, t('chat.version.ownEdits'));
      const what = p.summary.join('; ') || t('chat.fallbackSummary');
      const message = taken < total ? t('chat.version.some', { what, taken, total }) : what;
      const v = await acceptProposal(projectId, { code, message, proposalId: p.id, accepted: taken, total });
      props.onSaved(code);
      show(code);
      decide({ proposalId: p.id, status: 'accepted', accepted: taken, total, versionId: v.id, previousVersionId: v.previousVersionId });
      setVersions((x) => [...x, v]);
      return true;
    } catch (e) {
      if (e instanceof CheckFailedError) {
        // a version that does not play is never kept by itself: it is set aside, and the chat says why
        await setAside(p, e.problem, t('chat.land.notPlayable', { problem: e.problem }));
      } else if (e instanceof StaleVersionError) {
        // saved somewhere else meanwhile (another tab kept it): show what the server has
        void loadChat(projectId).catch(() => {});
      } else {
        if (e instanceof OfflineError) props.onOffline();
        setFailure(p.id, { error: t('chat.notSaved', { error: appErrorText(e) }) });
      }
      return false;
    } finally {
      setActing(null);
    }
  };
  /** A change that cannot be kept (it does not play, or the person edited the same lines): not kept, with the reason. */
  const setAside = async (p: Proposal, reason: string, shown: string) => {
    if (!projectId) return;
    const d: Decision = await recordDecision(projectId, { proposalId: p.id, status: 'rejected', reason }).catch(() => ({ proposalId: p.id, status: 'rejected' as const, reason }));
    decide(d);
    setFailure(p.id, { error: shown });
  };

  /**
   * A finished change is kept by itself: its clean changes go in (lines the person edited since asking keep their
   * text), it is saved as a version, and the review bar offers Before / After, Undo and Try another. The same for one
   * the page finds waiting in the stored chat: a reply finished while the page was away.
   */
  const land = async (p: Proposal) => {
    const id = projectId;
    if (!id) return;
    const w = writingFor.current;
    const current = w?.id === p.id ? w.original : latest.current.getCode();
    stopWriting();
    const m = merge3(p.baseCode, p.code, current);
    if (!m.hunks.length) return;   // already in the code: the card says so
    const take = defaultChoice(m);
    if (!take.size) { fast.dropped(p.id); await setAside(p, 'The person edited the same lines meanwhile.', t('chat.land.conflict')); return; }
    const keptCode = applyMerge(m, take);
    if (!(await accept(p, keptCode, current, take.size, m.hunks.length))) { fast.dropped(p.id); return; }
    if (latest.current.projectId !== id) return;
    fast.kept(p.id, keptCode, !getRuntime().soundNeedsTap());
    setLanded({ id: p.id, beforeCode: current });
    const view = latest.current.getEditorView();
    if (view && latest.current.editsInEditor) showLanded(view, current);
  };
  useEffect(() => {
    // read now, not when the chat changed: a reply picked up after a wait is marked as arrived just after its chat is set
    const p = waitingToLand && toLand(items, statuses, landRule(versions));
    if (!p || busy || acting !== null || !projectId || loadedFor !== projectId || props.getSavedCode() === null || props.holdLanding || landing.current.has(p.id)) return;
    landing.current.add(p.id);
    void land(p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingToLand, busy, acting, projectId, loadedFor, props.holdLanding]);
  /** The review bar goes (the next message went out, or the change was undone); the change itself stays as it is. */
  const dismissLanded = () => {
    setLanded(null);
    const view = latest.current.getEditorView();
    if (view) clearLanded(view);
  };

  /**
   * Undo an accepted change: Claude's edit is taken back out of the buffer as it is now (a 3-way merge,
   * so later edits stay), and the result is saved as a new version.
   */
  const revert = async (p: Proposal, d: Decision): Promise<string | null> => {
    if (!projectId || !d.versionId || !d.previousVersionId) return null;
    setActing(p.id);
    setFailure(p.id, null);
    try {
      const [after, before] = await Promise.all([getVersion(projectId, d.versionId), getVersion(projectId, d.previousVersionId)]);
      const current = props.getCode();
      const m = merge3(after.code, before.code, current);
      const code = applyMerge(m);
      const kept = m.hunks.filter((h) => h.kind === 'conflict').length;
      if (code === current) throw new Error(t('chat.revert.nothing'));
      await saveOwnEdits(current, t('chat.version.ownEditsBeforeRevert'));
      const v = await saveProject(projectId, code, t('chat.version.reverted', { what: p.summary.join('; ') || t('chat.fallbackSummary') }));
      setVersions((x) => [...x, v]);
      props.onSaved(code);
      show(code);
      decide(await recordDecision(projectId, { proposalId: p.id, status: 'reverted', versionId: v.id }));
      if (kept) setFailure(p.id, { error: t('chat.revert.kept', { count: kept }) });
      return code;
    } catch (e) {
      setFailure(p.id, { error: t('chat.revert.failed', { error: appErrorText(e) }) });
      return null;
    } finally {
      setActing(null);
    }
  };
  /**
   * Undo, from the review bar: the change is taken back out, the bar goes, one quiet line in the chat says so, and
   * the earlier version plays. It still counts as one used free change (the reply was finished).
   */
  const undo = async (p: Proposal, o: { play?: boolean } = {}): Promise<boolean> => {
    const d = decisions.get(p.id);
    if (!canUndo(d)) return false;
    const code = await revert(p, d);
    if (code === null) return false;
    setUndone({ id: p.id, n: versionNo(d.previousVersionId) });
    setPreviewing(null);
    dismissLanded();
    follow.pin();
    if (o.play === false) props.stopPlayback();
    // (a game table that plays goes on)
    else if (!getRuntime().soundNeedsTap() && !tableSounds()) props.play(code).catch(() => {});
    return true;
  };
  /** Try another: this change is undone, and its request is asked again. */
  const tryAnother = async (p: Proposal) => {
    if (offeredIds.current.has(p.id)) return;
    const again = requestOf(itemsRef.current, p.id);
    if (!(await undo(p, { play: false })) || !again) return;
    void send(again);
  };

  /** The reply so far, written into the editor (read-only, marked against the code it started from). */
  const writeIntoEditor = (p: Proposal) => {
    const view = latest.current.getEditorView();
    if (!latest.current.editsInEditor || !view) return;
    const w = writingFor.current;
    if (w && w.id !== p.id) return;
    const original = w?.original ?? view.state.doc.toString();
    // edits typed after asking stay in (the same 3-way merge the card uses)
    const m = merge3(p.baseCode, p.code, original);
    if (!w) {
      if (!m.hunks.length) return;
      latest.current.onShowCode?.();
      writingFor.current = { id: p.id, original };
      setReviewing({ id: p.id, original });
    }
    showWriting(view, original, applyMerge(m, defaultChoice(m)));
  };
  /** The turn ended without a finished proposal: the editor gets its code back. */
  const stopWriting = () => {
    const view = latest.current.getEditorView();
    if (!writingFor.current || !view) return;
    writingFor.current = null;
    endWriting(view);
    setReviewing(null);
  };

  // ---- an offered version (land.ts isOffer; the day-3 come-back mail's): never saved by itself
  /** The offered versions this page showed, by id: a kept one has no "Try another". */
  const offeredIds = useRef(new Set<string>());
  /** The offered version on the track as it is now (the person's own edits since stay in). */
  const offerCode = (p: Proposal): string => {
    const m = merge3(p.baseCode, p.code, latest.current.getCode());
    return applyMerge(m, defaultChoice(m));
  };
  /** Plays the offered version as a preview: the track itself is untouched. */
  const playOffer = (p: Proposal) => { offeredIds.current.add(p.id); preview(p.id, offerCode(p), 'proposal'); };
  /** "Keep this version": the person's own tap saves it, through the same path as any kept change. No free change is used. */
  const keepOffer = async (p: Proposal) => {
    const id = projectId;
    if (!id || acting !== null) return;
    offeredIds.current.add(p.id);
    const current = latest.current.getCode();
    const m = merge3(p.baseCode, p.code, current);
    const take = defaultChoice(m);
    if (!m.hunks.length || !take.size) { await setAside(p, 'The person edited the same lines meanwhile.', t('chat.land.conflict')); return; }
    const code = applyMerge(m, take);
    if (!(await accept(p, code, current, take.size, m.hunks.length))) return;
    if (latest.current.projectId !== id) return;
    track('offer-tap', { kind: 'keep' });
    setLanded({ id: p.id, beforeCode: current });
    // it goes on playing (or starts): what the person kept is what sounds
    if (!getRuntime().soundNeedsTap()) preview(p.id, code, 'proposal');
  };
  /** "No thanks": the offer goes; the chat keeps one quiet line. Nothing was saved. */
  const dismissOffer = async (p: Proposal) => {
    if (!projectId || acting !== null) return;
    if (previewing?.id === p.id) stopPreview();
    track('offer-tap', { kind: 'dismiss' });
    const reason = 'The person did not want this version.';
    decide(await recordDecision(projectId, { proposalId: p.id, status: 'rejected', reason }).catch(() => ({ proposalId: p.id, status: 'rejected' as const, reason })));
  };
  const offerCard = (p: Proposal) => {
    const playingIt = previewing?.id === p.id && previewing.which === 'proposal';
    const what = p.summary.join('; ') || t('chat.fallbackSummary');
    const error = failures.get(p.id)?.error;
    return (
      <section key={`p-${p.id}`} className="offer-card" aria-label={t('chat.offer.label')} data-testid="offer-card">
        <div className="track-card continue-card">
          <span className="track-card-text"><strong>{what.charAt(0).toLocaleUpperCase() + what.slice(1)}</strong><span>{t(playingIt ? 'chat.offer.playing' : 'chat.offer.sub')}</span></span>
          <button type="button" className={`player-play${playingIt ? ' on' : ''}`} aria-label={t(playingIt ? 'studio.player.stop' : 'chat.offer.play')}
            onClick={() => { if (playingIt) stopPreview(); else playOffer(p); }}>
            {playingIt
              ? <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor" /></svg>
              : <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 4.2v11.6L16 10z" fill="currentColor" /></svg>}
          </button>
        </div>
        {error && <p className="msg-note" role="alert">{error}</p>}
        <div className="offer-actions">
          <button type="button" className="btn btn-primary" disabled={acting !== null} onClick={() => void keepOffer(p)}>{t('chat.offer.keep')}</button>
          <button type="button" className="btn-link" disabled={acting !== null} onClick={() => void dismissOffer(p)}>{t('chat.offer.dismiss')}</button>
        </div>
      </section>
    );
  };

  const preview = (id: string, code: string, which: 'proposal' | 'original') => {
    setPreviewing({ id, which });
    props.play(code).catch((e) => { setPreviewing(null); setFailure(id, { error: t('chat.playFailed', { error: appErrorText(e) }) }); });
  };
  const stopPreview = () => {
    if (!previewing) return;
    setPreviewing(null);
    props.stopPlayback();
  };

  useEffect(() => {
    const a = props.autoSend;
    if (!a || autoSent.current === a.id || autoSentIds.has(a.id) || busy || !projectId || loadedFor !== projectId || props.hosted?.limit || (a.projectId && a.projectId !== projectId)) return;
    autoSent.current = a.id;
    autoSentIds.add(a.id);
    setRefused(null);
    void send(a.text, a);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.autoSend, busy, projectId, loadedFor, props.hosted?.limit]);

  // ---- view -------------------------------------------------------------------------------------------

  const hasSel = sel.range.to > sel.range.from;
  const chips = quickActions(props.report ?? null);
  // Arabic mode's card is the newest item: its Arabic ideas are the next ideas (the generic ones wait)
  const arabicLast = items.at(-1)?.kind === 'arabic';
  // "The feel" card with buttons: the newest reply's (chatModel liveFeelAt)
  const liveFeel = liveFeelAt(items);
  const pick = (text: string) => { setInput(text); requestAnimationFrame(() => box.current?.focus()); };
  // while a reply is written into the editor, the cards compare against the buffer as it was before it
  const baseForCards = reviewing ? reviewing.original : props.currentCode;
  // the reply being waited for: the last one, with no words yet (or the page is picking a lost reply up)
  const waitingAt = busy ? items.map((it) => it.kind).lastIndexOf('assistant') : -1;

  // a phone: the picture of the track's parts at the head of the chat; a kept version brings a card
  const ph = props.phone;
  // a phone before its stored chat is in: no card and no composer yet, or the waiting change docked a moment later
  // would push the composer up in sight (the first screen jumped about 150 px on a slow phone)
  const chatWait = Boolean(ph && projectId && settledFor !== projectId);
  // the composer grows with its text (up to a third of the window); measured again
  // when a phone shows it, since a hidden box measures nothing
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, Math.round(window.innerHeight * 0.3))}px`;
  }, [input, chatWait]);
  // the welcome-back block, once this track's stored chat is in (a reply still running, or a change that waited, ends it)
  const wb = props.welcome && projectId && loadedFor === projectId && settledFor === projectId && !busy && !pickingUp ? props.welcome : null;
  const wbShown = Boolean(wb);
  // ---- the one rule for cards that ask for a decision (chat/asks.ts): never two at once ----
  const friends = useFriend();
  const friendsHere = Boolean(props.hosted && projectId && !wb && friends.projectId === projectId && friends.versions.length > 0);
  const offerWaits = items.some((it) => it.kind === 'proposal' && isOffer(it) && (statuses.get(it.proposal.id) ?? 'pending') === 'pending');
  const shortScreen = useMedia(shortQuery());   // a phone held sideways has no room for it: it waits, unspent, for the phone upright
  const appAsk = useAppAsk({ hosted: Boolean(props.hosted), moment: Boolean(!shortScreen && projectId && !wb && !busy && !pickingUp && settledFor === projectId && [...statuses.values()].includes('accepted')) });
  const asking = chatAsk({
    push: appAsk === 'push', install: appAsk === 'install',
    // a friend's version of this track waits (its card is in the chat, so not under the welcome-back block), and the
    // maker did not put it off ("Later": the cards under it get their turn, the friend's line keeps a way back)
    friend: friendsHere && !friends.later,
    limit: Boolean(limit),
    test: Boolean(props.ask),
    // a version the product made waits in this chat (the day-3 come-back mail's)
    offer: !wb && offerWaits,
    // a change was just kept (it is in the review bar) and no reply runs; never beside a friend's version, put off or not
    share: Boolean(props.hosted && projectId && !wb && landedProposal && !busy && !pickingUp) && !friendsHere,
  });
  useEffect(() => { props.onAsk?.(asking); }, [asking]);   // eslint-disable-line react-hooks/exhaustive-deps
  // more changes on the spot, on every plan; where Pro is offered too, that stays the first way on
  const topUps = props.hosted?.canTopUp && props.onTopUp ? (
    <div className="topup-packs">
      {TOP_UPS.map((p, i) => (
        <button key={p.pack} className={`btn ${i === 0 && !limit?.canUpgrade ? 'btn-primary' : 'btn-outline'} topup-pack`} onClick={() => props.onTopUp!(p.pack, input)}><strong>{price(p.price)}</strong><span>{t('chat.topUp.changes', { count: p.changes })}</span></button>
      ))}
    </div>
  ) : null;
  // the text box is switched off under Free's weekly limit card; and under any plan limit whose card waits behind a
  // stronger one (a friend's version): the limit holds all the same, and the counter under the box says why
  const off = Boolean(freeCard) || (Boolean(limit) && asking !== 'limit');
  const wbOut = Boolean(limit);
  useEffect(() => { if (wbShown) track('welcome-back', { state: wbOut ? 'no-changes' : 'ideas' }); }, [wbShown]);   // eslint-disable-line react-hooks/exhaustive-deps
  // this week's idea on the block: counted once per showing, while it is still to make
  const weekShown = wbShown && Boolean(props.week) && !props.week?.now.made;
  useEffect(() => { if (weekShown) track('week-idea-shown', { place: 'welcome', state: wbOut ? 'no-changes' : 'open' }); }, [weekShown]);   // eslint-disable-line react-hooks/exhaustive-deps
  const welcomeBlock = () => {
    const w = wb!;
    const total = props.report?.map?.totalCycles ?? 0;
    const length = total > 0 ? waitClock(total / (readTempo(props.currentCode)?.cps ?? DEFAULT_CPS)) : '';
    const changed = changedAgo(w.updatedAt);
    // with no changes left there are no ideas to tap: the card below the block says what to do
    const ideas = limit ? [] : welcomeIdeas(chips);
    const week = props.week ?? null;
    const weekOut = week ? weekOutLine(week.now, freeNow?.freeReplies) : null;
    const weekIsOpen = Boolean(week?.now.made && week.now.made.id === projectId);
    return <>
      <button type="button" className="btn-link welcome-earlier" onClick={() => endWelcome('earlier-chat')}>{t('chat.welcome.earlier')}</button>
      <section className="welcome-back" aria-labelledby="welcome-title">
        <h2 id="welcome-title">{t('chat.welcome.title')}</h2>
        <div className="welcome-group">
          <p className="block-label">{t('chat.welcome.continue')}</p>
          <div className="track-card continue-card">
            <button type="button" className="continue-open" onClick={() => endWelcome('continue-open')}>
              <span className="track-card-tile"><WaveIcon /></span>
              <span className="track-card-text"><strong>{props.title}</strong><span>{length && changed ? `${length} · ${changed}` : length || changed}</span></span>
            </button>
            <button type="button" ref={w.playing ? undefined : w.playButton} className={`player-play${w.playing ? ' on' : ''}`}
              aria-label={w.playing ? t(w.pauses ? 'studio.phone.pause' : 'studio.player.stop') : t('studio.player.play')}
              onClick={() => { if (w.playing) { w.onPause(); return; } track('welcome-tap', { kind: 'continue-play' }); w.onPlay(); }}>
              {w.playing && w.pauses
                ? <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><rect x="5.5" y="4.5" width="3" height="11" rx="1" fill="currentColor" /><rect x="11.5" y="4.5" width="3" height="11" rx="1" fill="currentColor" /></svg>
                : w.playing
                ? <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor" /></svg>
                : <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 4.2v11.6L16 10z" fill="currentColor" /></svg>}
            </button>
          </div>
          {/* the track above IS this week's track: one line says so, no second card of the same track */}
          {weekIsOpen && <p className="block-label week-same">{t('chat.week.yours')}</p>}
        </div>
        {week && !weekIsOpen && (week.now.made ? (
          <div className="welcome-group week-made">
            {/* in the chip's place: the track made from this week's idea, as a track card (its name, and what it is) */}
            <button type="button" className="track-card week-card" onClick={week.onOpen}>
              <span className="track-card-tile"><WaveIcon /></span>
              <span className="track-card-text"><strong>{week.now.made.name}</strong><span>{t('chat.week.yours')}</span></span>
            </button>
          </div>
        ) : (
          <div className={`welcome-group week-new${limit ? ' off' : ''}`}>
            <p className="block-label" id="welcome-week">{t('chat.week.new')}</p>
            <div className="idea-chips" role="group" aria-labelledby="welcome-week">
              {/* with nothing left to answer with it cannot be tapped; the line under it says when that changes */}
              <button type="button" className="idea-chip week" disabled={props.needsKey || Boolean(limit)} onClick={() => week.onMake('welcome')}><b>{weekChip(week.now).label}</b> {weekChip(week.now).idea}</button>
            </div>
            {limit && weekOut && <p className="msg-note week-out">{weekOut}</p>}
          </div>
        ))}
        {ideas.length > 0 && (
          <div className="welcome-group">
            <p className="block-label" id="welcome-ideas">{t('chat.welcome.try')}</p>
            <div className="idea-chips" role="group" aria-labelledby="welcome-ideas">
              {ideas.map((c) => <button key={c} type="button" className="idea-chip" disabled={props.needsKey} onClick={() => { endWelcome('idea'); void send(c); }}>{c}</button>)}
            </div>
          </div>
        )}
        <button type="button" className="btn-link welcome-new" onClick={() => { track('welcome-tap', { kind: 'new-track' }); w.onNewTrack(); }}>{t('chat.welcome.newTrack')}</button>
      </section>
    </>;
  };
  // the one line about free changes under the box while the block shows: the week's changes, or with none left the
  // day the new ones come (the chat's own counter, always in view, takes its place once the block is gone)
  const freeNote = wb ? freeChangesLine(freeNow?.freeReplies) : null;
  const trackLine = (sub: string) => ph && (
    <button type="button" className="track-card" onClick={ph.onOpenTrack}>
      <span className="track-card-tile"><WaveIcon /></span>
      <span className="track-card-text"><strong>{ph.name}</strong><span>{sub}</span></span>
    </button>
  );
  // an empty chat: the picture sits at the chat's foot, on the ideas (in thumb reach); it moves up as the chat grows
  const partsPicture = ph && projectId && !chatWait && <div ref={ph.strip} className={`phone-strip-host${items.length === 0 && queued.length === 0 ? ' foot' : ''}`} />;
  const phoneProposal = (p: Proposal, status: string, d?: Decision, stays = false) => {
    const what = p.summary.join('; ') || t('chat.fallbackSummary');
    if (status === 'accepted') {
      const n = versionNo(d?.versionId);
      return <div key={`p-${p.id}`} className="msg-kept">{trackLine(n ? t('chat.phone.keptN', { n }) : t('chat.phone.kept'))}</div>;
    }
    // undone in this visit: the one quiet line says which version plays again
    if (status === 'reverted' && undone?.id === p.id && undone.n) return <p key={`p-${p.id}`} className="msg-note">{t('chat.phone.undoneN', { what, n: undone.n })}</p>;
    // set aside by itself (it did not play, or the same lines were edited): not kept, with why
    if (status === 'rejected' && d?.reason) return <p key={`p-${p.id}`} className="msg-note" role={failures.get(p.id)?.error ? 'alert' : undefined}>{failures.get(p.id)?.error ?? t('chat.phone.notKept', { what })}</p>;
    if (status === 'rejected' || status === 'reverted') return <p key={`p-${p.id}`} className="msg-note">{t('chat.phone.undone', { what })}</p>;
    if (status === 'superseded') return <p key={`p-${p.id}`} className="msg-note">{t('chat.phone.notKept', { what })}</p>;
    // could not be saved (offline, say): the chat says so; it is tried again when the track is opened next
    if (status === 'pending' && failures.get(p.id)?.error) return <p key={`p-${p.id}`} className="msg-note" role="alert">{failures.get(p.id)!.error}</p>;
    // from the stored chat and not kept by itself (made before changes were kept by themselves, or stopped part-way)
    if (stays) return <p key={`p-${p.id}`} className="msg-note">{t('chat.phone.notKept', { what })}</p>;
    return null;   // being kept, or still being written
  };
  const sendOrStop = busy && !input.trim()
    ? <button type="button" className="send-round stop" onClick={() => void stop()} disabled={stopping} aria-label={stopping ? t('chat.stopping') : t('chat.stop')}><StopIcon /></button>
    : <button type="button" className={`send-round${input.trim() && !off ? ' on' : ''}`} disabled={!projectId || props.needsKey || off} aria-label={busy ? t('chat.send.steer') : t('chat.send')} onClick={() => void send()}><ArrowUpIcon /></button>;

  return (
    <div className="chat-panel">
      <div className="chat-head">
        {props.leading}
        {props.project && <button className="chat-crumb" onClick={props.project.onOpen} title={t('chat.openProject', { name: props.project.name })}>{props.project.name}<span aria-hidden="true">/</span></button>}
        <div className="chat-title-wrap">
          <h2 className="chat-title">
            {props.titleMenu
              ? <button className="chat-title-button" aria-haspopup="menu" aria-expanded={titleOpen} onClick={() => setTitleOpen((o) => !o)}>
                <span className="visually-hidden">{t('chat.titleLabel')}</span><span className="chat-title-text" title={props.title}>{props.title}</span>
                <svg className="ic ic-3 chat-title-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </button>
              : <><span className="visually-hidden">{t('chat.titleLabel')}</span><span className="chat-title-text" title={props.title}>{props.title}</span></>}
          </h2>
          {titleOpen && props.titleMenu && <ProjectMenu className="title-menu" onClose={() => setTitleOpen(false)}>{props.titleMenu(() => setTitleOpen(false))}</ProjectMenu>}
        </div>
        {!props.hosted && (cost.last !== undefined || cost.today !== undefined) && (
          <span className="chat-cost" title={t('chat.cost.title')}>
            {cost.last !== undefined && <>{t('chat.cost.last', { amount: usd(cost.last) })}<span aria-hidden="true"> · </span></>}
            {cost.today !== undefined && <>{t('chat.cost.today', { amount: usd(cost.today) })}</>}
          </span>
        )}
        {props.headTools && <div className="chat-head-tools">{props.headTools}</div>}
      </div>
      {props.offline && <div className="banner" role="alert">{t(props.projectId ? 'chat.offline' : 'studio.app.offline')}</div>}
      {props.needsKey && !props.offline && (
        <div className="cta">
          <span>{t('chat.needsKey')}</span>
          <button className="btn btn-primary" onClick={props.onOpenSettings}>{t('chat.addKey')}</button>
        </div>
      )}
      <div className={`chat${wb ? ' welcome' : ''}`} ref={list} aria-label={t('chat.messages')} onScroll={(e) => { follow.scrolled(e.currentTarget); if (ph && away === follow.pinned) setAway(!follow.pinned); }}>
        {wb ? welcomeBlock() : <>
        {partsPicture}
        {/* a copy of a ready track: what it is, and the product's own changes to tap, one tap each */}
        {props.copyOf && projectId && items.length === 0 && queued.length === 0 && !chatWait && (
          <div className="msg ai copy-note" data-copy-note>
            <p>{t('chat.copy.line', { name: props.copyOf })}</p>
            {!ph && !limit && (
              <div className="idea-chips" role="group" aria-label={t('chat.copy.ideas')}>
                {welcomeIdeas(chips).map((c) => <button key={c} type="button" className="idea-chip" disabled={props.needsKey || busy} onClick={() => void send(c)}>{c}</button>)}
              </div>
            )}
          </div>
        )}
        {!ph && items.length === 0 && !props.copyOf && (
          <div className="chat-empty">
            <p className="chat-empty-title">{t(projectId && props.currentCode.trim() ? 'chat.emptyTrack' : 'chat.empty')}</p>
          </div>
        )}
        {items.flatMap((it, k) => [
          it.kind === 'user' ? (
            <div key={k} className={`msg user${it.fresh ? ' fresh' : ''}`}>
              <div className="msg-label">{t('chat.you')}</div>
              {it.selection && <span className="chip" title={t('chat.characters', { from: String(it.selection.from), to: String(it.selection.to) })}>{it.scope ?? t('chat.selectionOnly')}</span>}
              {it.text}
            </div>
          ) : it.kind === 'assistant' ? (
            <div key={k} className="msg ai">
              <div className="msg-label">{t('chat.who')}</div>
              {it.tools.map((t, i) => <div key={i} className="msg-tool" title={t.detail}>{t.text}</div>)}
              {it.text ? replyText(it.text) : null}
              {k === waitingAt && !it.waitingFor && (!it.text || pickingUp) && !it.stopped && it.cost === undefined
                && (fastActive(fast.run)
                  ? <FastWait run={fast.run} since={waitSince} phone={Boolean(ph)} />
                  : <Wait since={waitSince} words={waitWords(waitSummary)} phone={Boolean(ph)} free={Boolean(props.hosted?.freeReplies)} />)}
              {it.stopped && <div className="msg-stopped">{t('chat.stopped')}</div>}
              {it.waitingFor && (
                <div className="msg-waiting" role="status">
                  {t('chat.waitingFor', { name: it.waitingFor })}
                  {it.canTakeOver && <button type="button" className="btn btn-ghost" onClick={() => { takeOver.current = true; takeOverNow.current(); }}>{t('chat.takeOver')}</button>}
                </div>
              )}
              {it.cost !== undefined && !props.hosted && <div className="msg-cost">{usd(it.cost)}</div>}
            </div>
          )
          : it.kind === 'arabic' ? (
            // not while the change above it is still being kept: a tap then would send the code from before it
            <ArabicReply key={k} card={it.card} fresh={it.fresh} latest={k === items.length - 1} disabled={busy || Boolean(limit) || acting !== null || Boolean(waitingToLand)}
              onSend={(text, picks) => void send(text, null, picks)} />
          )
          : it.kind === 'card' ? (
            <figure key={k} className="msg-card">
              {/* an image, so nothing inside the server's SVG can run */}
              {/* its height arrives when it has decoded: follow that too */}
              <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(it.svg)}`} alt={it.alt} onLoad={keepNewest} />
            </figure>
          )
          : it.kind === 'feel' ? (
            <FeelCard key={k} feel={it.feel} actions={k !== liveFeel ? null : {
              onPlay: () => { props.play(props.getCode()).catch(() => {}); },
              onUndo: landedProposal && !busy ? () => { void undo(landedProposal); } : undefined,
              onChange: () => { track('feel-change', { where: 'chat' }); pick(t('chat.feel.changeText')); },
              busy: acting !== null,
            }} />
          )
          : it.kind === 'proposal' ? (() => {
              const p = it.proposal;
              const d = decisions.get(p.id);
              const stays = staysOpen(it);
              // an offered version nobody decided on: its own card, the same on a phone and a laptop
              // (while a stronger card asks something, chat/asks.ts, it waits as one quiet line)
              if (isOffer(it) && (statuses.get(p.id) ?? 'pending') === 'pending') {
                return asking === 'offer' ? offerCard(p) : <p key={`p-${p.id}`} className="msg-note offer-waits" data-offer-waits="">{t('chat.offer.waits')}</p>;
              }
              // "Share after Keep": one quiet line under the change that was just kept (the one in the review bar). Hosted
              // accounts only, and never while a reply runs or is being picked up. Only when no stronger card asks something
              // (chat/asks.ts): not beside the limit card (it has its own "Share this track"), a named test's ask, or a friend's
              // version
              const shareLine = asking === 'share' && projectId && landedProposal?.id === p.id
                && <ShareLine key={`share-${p.id}`} projectId={projectId} changeId={p.id} name={props.title} phone={Boolean(ph)} playing={props.playing} onGrew={keepNewest} />;
              if (ph) return [phoneProposal(p, statuses.get(p.id) ?? 'pending', d, stays), shareLine];
              return [
                <DiffCard key={`p-${p.id}`} proposal={p} status={statuses.get(p.id) ?? 'pending'} decision={d}
                  currentCode={baseForCards}
                  writing={reviewing?.id === p.id}
                  compact={Boolean(props.editsInEditor || props.noEditor)}
                  failure={failures.get(p.id)}
                  stays={stays}
                  note={landedProposal?.id === p.id
                    ? `${d?.total && d.accepted !== undefined && d.accepted < d.total ? t('chat.card.acceptedSome', { accepted: d.accepted, total: d.total }) : fresh.current.has(p.id) ? t('chat.card.keptPlaying') : t('chat.card.acceptedAll')} ${t(props.noEditor ? 'chat.card.barPlayer' : 'chat.card.barCode')}`
                    : undone?.id === p.id && statuses.get(p.id) === 'reverted' && undone.n ? t('chat.card.undoneN', { n: undone.n }) : undefined} />,
                shareLine,
              ];
            })()
          : <div key={k} className={`msg err${it.upgrade ? ' upsell' : ''}`} role="alert">
              <span>{it.text}</span>
              {!it.auth && !it.upgrade && !it.own && <ReportProblem error={it.text} />}
              {it.auth && <button className="btn btn-outline" onClick={props.onOpenSettings}>{t('chat.openSettings')}</button>}
              {it.upgrade && props.onUpgrade && <button className="btn btn-outline" onClick={props.onUpgrade}>{upgradeLabel}</button>}
            </div>,
          // first sound fast: the two measured times, under the reply that made the track
          fast.times && it.kind === 'proposal' && it.proposal.id === fast.times.id && statuses.get(it.proposal.id) === 'accepted'
            ? <p key={`fast-${k}`} className="msg-note first-sound" data-testid="first-sound">{fast.times.line.split(fast.times.first)[0]}<b>{fast.times.first}</b>{fast.times.line.split(fast.times.first).slice(1).join(fast.times.first)}</p>
            : null,
        ])}
        {/* a friend's version: its line and card; while a stronger card asks something, the line alone (chat/asks.ts) */}
        <FriendCard projectId={projectId} name={props.title} host={props} phone={Boolean(ph)} waits={asking === 'limit' || asking === 'test' || asking === 'offer'} onOpenTrack={ph?.onOpenTrack} onKept={(v) => setVersions((x) => [...x, v])} onGrew={keepNewest} />
        {queued.map((q) => (
          <div key={q.id} className="msg user queued" aria-label={t('chat.queued.label')}>
            <span className="msg-queued-text">{q.text}</span>
            <span className="msg-queued-bar">
              <span className="msg-queued-note">{t('chat.queued.note')}</span>
              <span className="msg-queued-actions">
                <button type="button" className="btn btn-ghost" onClick={() => takeBack(q.id, true)}>{t('chat.queued.edit')}</button>
                <button type="button" className="btn btn-ghost" onClick={() => takeBack(q.id, false)}>{t('chat.queued.remove')}</button>
              </span>
            </span>
          </div>
        ))}
        {/* this week's track, once its first reply is in: when the next idea comes */}
        {props.weekNote && !busy && !pickingUp && queued.length === 0 && items.some((it) => it.kind === 'proposal') && <p className="msg-note week-note">{props.weekNote}</p>}
        </>}
      </div>
      <div className={`composer${chatWait ? ' composer-wait' : ''}`}>
        {ph && away && <button type="button" className="chat-jump phone-round" aria-label={t('chat.phone.newest')} onClick={() => { follow.pin(); keepNewest(); setAway(false); }}><ArrowDownIcon /></button>}
        {/* a phone: ideas for this track, one tap sends one (the product's own suggestions, as on a computer); not
            while the review bar shows, a reply runs or the keyboard is up (phone.css) */}
        {ph && projectId && !busy && !ph.review && !limit && !wb && !props.ask && !arabicLast && asking !== 'install' && asking !== 'push' && (
          <div className="ideas">
            <p className="ideas-label" id="ideas-label">{t('chat.phone.ideas')}</p>
            <div className="idea-chips" role="group" aria-labelledby="ideas-label">
              {(offered.length ? offered : chips).map((c) => <button key={c} type="button" className="idea-chip" disabled={props.needsKey} onClick={() => void send(c)}>{c}</button>)}
            </div>
          </div>
        )}
        {props.dock}
        {/* a named test's ask card: only when it is the one card that asks (the limit card is stronger) */}
        {asking === 'test' && props.ask}
        {(asking === 'install' || asking === 'push') && <AppAskCard which={asking} />}
        {limit && !freeCard && asking === 'limit' ? (
          <div className="chat-limit" role="status">
            <p>{limit.message}</p>
            {((limit.canUpgrade && props.onUpgrade) || topUps) && (
              <div className="ask-foot">
                {limit.canUpgrade && props.onUpgrade && <button className="btn btn-primary" onClick={props.onUpgrade}>{upgradeLabel}</button>}
                {topUps}
              </div>
            )}
          </div>
        ) : <>
        {/* Free's week of free changes is used: the track is saved, the real day the next ones come, and two ways on. The
           chat box stays in view under it, switched off */}
        {freeCard && asking === 'limit' && (
          <div className="chat-limit free-limit" role="status">
            <p>{freeCard.used} {freeCard.saved} <strong>{freeCard.next}</strong></p>
            <div className="ask-foot">
              <div className="limit-actions">
                {props.onShare && projectId && <button type="button" className="btn btn-outline" onClick={props.onShare}>{ph && <ShareIcon />}{t('account.billing.shareTrack')}</button>}
                {limit?.canUpgrade && props.onUpgrade && <button type="button" className="btn btn-primary" onClick={props.onUpgrade}>{upgradeLabel}</button>}
              </div>
              {/* not over a phone's welcome-back block, which must fit with no scroll: they come with the open track */}
              {!(ph && wb) && topUps}
            </div>
          </div>
        )}
        {/* a computer: the suggestions sit on the box from its first paint, with a chat or without (they came with
            the stored chat, and the box grew under the player's rows) */}
        {!ph && projectId && !busy && !off && !wb && !arabicLast && !(props.copyOf && items.length === 0) && (
          <div className="quick-chips compact" aria-label={t('chat.suggestions')}>
            {(offered.length ? offered : chips).map((c) => <button key={c} className="quick-chip" title={c} onClick={() => pick(c)}>{c}</button>)}
          </div>
        )}
        {menuOpen && matches && (
          <SlashMenu matches={matches} active={menuAt} onHover={setMenuAt}
            onPick={(c) => { setInput(`/${c.name} `); requestAnimationFrame(() => box.current?.focus()); }} />
        )}
        {typedCommand && !busy && (
          <p className="composer-hint slash-current"><strong><bdi dir="ltr">/{typedCommand.name}</bdi></strong> {typedCommand.hint}. <span className="muted">{t('chat.slash.example', { example: typedCommand.example })}</span>{typedCommand.locked ? <span className="slash-lock">{typedCommand.locked}</span> : null}</p>
        )}
        <div className={`composer-box${off ? ' off' : ''}`}>
          <textarea ref={box} value={input} disabled={off} onChange={(e) => setInput(e.target.value)} placeholder={ph ? t('chat.phone.placeholder') : t('chat.placeholder')} rows={ph ? 1 : 2}
            autoCorrect="off" spellCheck={false} enterKeyHint={ph ? 'send' : undefined}
            aria-label={t('chat.messageLabel')}
            onFocus={readSelection}
            aria-controls={menuOpen ? 'slash-menu' : undefined}
            aria-activedescendant={menuOpen && matches?.[menuAt] ? `slash-${matches[menuAt].name}` : undefined}
            onKeyDown={(e) => {
              if (composing(e)) return;   // the input method's own keys (Enter commits its text): never a send
              if (menuOpen && matches?.length) {
                const n = matches.length, c = matches[Math.min(menuAt, n - 1)];
                if (e.key === 'ArrowDown') { e.preventDefault(); setMenuAt((i) => (i + 1) % n); return; }
                if (e.key === 'ArrowUp') { e.preventDefault(); setMenuAt((i) => (i - 1 + n) % n); return; }
                if (e.key === 'Tab' || (isEnter(e) && c.needsArgs)) { e.preventDefault(); setInput(`/${c.name} `); return; }
                if (isEnter(e)) { e.preventDefault(); void send(`/${c.name}`); return; }
                if (e.key === 'Escape') { e.preventDefault(); setMenuClosed(input); return; }
              }
              if (isEnter(e) && (e.metaKey || e.ctrlKey || (ph && !e.shiftKey))) { e.preventDefault(); void send(); }
              else if (e.key === 'Escape' && busy) { e.preventDefault(); void stop(); }
            }} />
          {deepLocked && deepHint && (
            <p className="composer-hint" id="deep-hint">
              {thinkDeeperHint(Boolean(props.hosted?.freeReplies), props.hosted?.trialUsed)}
            </p>
          )}
          {ph ? sendOrStop : <div className="composer-bar">
            <label className={`toggle${useSel ? ' on' : ''}`} title={t('chat.sel.title')}>
              <input type="checkbox" checked={useSel} disabled={off} onChange={(e) => { setUseSel(e.target.checked); readSelection(); }} />
              {useSel ? (hasSel ? sel.label : t('chat.sel.pick')) : t('chat.sel.toggle')}
            </label>
            {deepLocked
              ? <button type="button" className="toggle locked" disabled={off} aria-expanded={deepHint} aria-controls="deep-hint" onClick={() => setDeepHint((v) => !v)}>{t('chat.deep')}</button>
              : <label className={`toggle${deep ? ' on' : ''}`} title={t('chat.deep.title')}>
                  <input type="checkbox" checked={deep} disabled={off} onChange={(e) => setDeep(e.target.checked)} />
                  {t('chat.deep')}
                </label>}
            {busy && <button className="btn send stop" onClick={() => void stop()} disabled={stopping} title={t('chat.stop.title')}>{stopping ? t('chat.stopping') : <><svg className="ic ic-2-5" viewBox="0 0 10 10" aria-hidden="true"><rect x="1" y="1" width="8" height="8" rx="1.5" fill="currentColor" /></svg>{t('chat.stop')}</>}</button>}
            {/* while a reply runs, Send adds the message to it (read at its next step) */}
            {(!busy || input.trim()) && <button className="btn btn-primary send" disabled={!projectId || props.needsKey || off}
              title={props.needsKey ? t('chat.send.needsKey') : busy ? t('chat.send.steer') : undefined}
              onClick={() => void send()}>{t('chat.send')}<span className="send-keys"> {SEND_KEYS}</span></button>}
          </div>}
        </div>
        {/* Free: the counter is always in view, at every count ("0 of 5 free changes left this week."); the welcome-back
            block says its own line in its place (below) */}
        {!wb && freeLine && <p className="composer-note" data-testid="free-counter">{freeLine}</p>}
        </>}
        {freeNote && <p className="composer-note" data-testid="welcome-free">{freeNote}</p>}
      </div>
    </div>
  );
}
