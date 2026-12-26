import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ProjectSummary, SongGroup, VersionMeta } from '@shawarma/shared';
import { type AppSettings, type FreeMp3, type Me, OfflineError, ServerError, setShowCode as storeShowCode, pinProject, signOut, StaleVersionError, chatReady, createProject, getProject, getSettings, inspectCode, listCommands, listGroups, listProjects, listSamples, moveToGroup, createGroup, updateGroup, renameProject, saveProject } from './api';
import type { AppAction, SlashCommand } from '@shawarma/shared';
import { findSection } from './chat/slash';
import type { ExportRange } from './export/range';
import { setTempoBpm } from './editor/tempo';
import { checkProblem } from './chat/saveCheck';
import { Editor, type EditorHandle } from './editor/Editor';
import { Sidebar, TrackMenuItems } from './shell/Sidebar';
import { RowSplitter, Splitter, WorkPanel, type WorkTab } from './shell/WorkPanel';
import { MoreMenu, PanelBack, type PanelItem } from './shell/MoreMenu';
import { ActionSheet, CodeIcon, DownloadIcon, Drawer, LaptopIcon, MenuIcon, MoreIcon, narrowQuery, PencilIcon, PhoneBar, phoneQuery, PhoneSheet, ShareIcon, TrashIcon, useMedia, usePhone, useVisualViewport, VideoIcon, type MenuAction } from './shell/PhoneShell';
import { PhoneTracks } from './shell/PhoneTracks';
import { sendSongLink } from './seo/laptopLink';
import { track } from './seo/track';
import { narrowCode } from './shell/narrowCode';
import { getWeek, makeWeekProject } from './api';
import { getShare, songUrl } from './songs/api';
import { countShare, shareNow } from './songs/shareNow';
import { SoundsTab } from './sounds/SoundsTab';
import { ConsoleBadge, ConsoleTab } from './console/ConsoleTab';
import { consoleStore, isFailureNotice, logNotice } from './console/store';
import { ToastArea } from './console/Toast';
import { toasts } from './console/toastStore';
import { StatusBar, useDismissableDetails } from './editor/StatusBar';
import { restoreOutput } from './settings/audioOutput';
import { restoreVolume } from './settings/volume';
import { VolumeControl } from './settings/VolumeControl';
import { errorLocation, RuntimeError } from './runtime/errors';
import { applyTap, snapToExpression, soloProgram, trackControls, withArabicWords, type ArabicPicks } from '@shawarma/shared';
import { useInspect } from './sections/useInspect';
import { ChatPanel, type LandedChange, type WelcomeView } from './chat/ChatPanel';
import type { FastPlayer } from './chat/useFastSound';
import { isWriting, setCodeStep } from './editor/review';
import { PlayerView, type PlayPlace } from './player/PlayerView';
import { createTrackTaps, isCodeError } from './player/trackTaps';
import type { TapTools } from './player/TapTools';
import { ChangeStrip } from './player/ChangeStrip';
import type { Ask } from './chat/asks';
import { FriendCompare } from './friend/FriendCompare';
import { friend, friendOffer, useFriend } from './friend/store';
import { ViewChoice } from './player/ViewChoice';
import { ProjectsDialog } from './projects/ProjectsDialog';
import { MoveDialog } from './projects/MoveDialog';
import { limitFromStatus } from './chat/chatModel';
import { nextIdeaLine, takeWeekAsk, weekOutLine, weekRequest, weekTrackName, type WeekNow, type WeekPlace } from './chat/weekIdea';
import { useAccountMoments } from './account/moments';
import { analyseRange, exportSong } from './export/exportSong';
import { exportClip } from './export/clip';
import { useMusicForVideo } from './video/MusicForVideo';
import { exportAlbum } from './export/albumExport';
import { safeFileName } from './export/zip';
import { exportFileUrl, listExports } from './projects/api';
import { SettingsDialog } from './settings/SettingsDialog';
import { VisualsPanel } from './visuals/VisualsPanel';
import { serverErrorText } from './songs/pageError';
import { getRuntime, isWebKitOnly } from './runtime/client';
import { ExportsTab } from './export/ExportsTab';
import { gameAction, GameSheetHost, openGameSheet, type ThemeSource } from './export/GameFiles';
import { makeThemeSet, setScenes } from './export/themeSet';
import { partsAction, PartsSheetHost } from './export/PartsPack';
import { DEFAULT_RANGE, ExportOptions, type RangeChoice, toExportRange } from './export/ExportOptions';
import { HistoryTab, versionLabel } from './history/HistoryTab';
import { ConfirmDialog } from './projects/Modal';
import { type NewProjectMode, NewProjectDialog, RenameDialog } from './projects/NewProjectDialog';
import { deleteForever, deleteProject, duplicateProject, listTrash, revealInFinder } from './projects/api';
import { type Draft, clearAllDrafts, clearDraft, draftTime, loadDraft, setDraftOwner, syncDraft } from './projects/drafts';
import { AccountMenu } from './account/AccountMenu';
import { AllowanceMeter } from './account/AllowanceMeter';
import { UpgradeDialog, upgradeAction } from './account/UpgradeDialog';
import { getBillingStatus, getTrackReceipts, openPortal, startTopUp, type BillingStatus } from './account/billingApi';
import { paidText, TAKE_STARTED, TakeTrackWall } from './account/TakeTrackWall';
import { canDownloadMp3, canDownloadTrack, canHideVideoMark, downloadWall, videoMaxSeconds, type DownloadRule } from './account/downloadRule';
import { TrackYours } from './account/TrackYours';
import { AccountDialog } from './account/AccountDialog';
import { BillingBanner, LegalBanner } from './account/Banners';
import { TestAsk } from './account/TestAsk';
import { billingLine, freeRenewal, freeRepliesLine, freeStartLine, testAsk, testBanner, watchRenewal, topUpLeftLine, willCharge } from './account/billingCopy';
import { TrashDialog } from './projects/TrashDialog';
import { ShareDialog } from './songs/ShareDialog';
import { trashNote } from './projects/trashCopy';
import { AskFirst } from './projects/AskFirst';
import { arabicAskParam, askParam, withoutAsk } from './landing/askPrefill';
import { someoneAsked } from './someone/someone';
import { startCardAsked } from './projects/askCards';
import { usageOf } from './account/usage';
import { UsageCard, UsageRing } from './account/UsageCard';
import { tableSounds } from './table/store';
import { BoardDock, BoardPane, BoardScreen, changeSceneDraft, sceneChangeOff, useScenes, type BoardIntent } from './table/mount';
import { blankFor, starterName } from './projects/starter';
import { takeGameAsk, takeOpenRequest, triedPlaysOnOpen } from './projects/openLink';
import { opensWithWelcome, takeSeen, type Seen } from './chat/welcomeBack';
import { remixSong } from './songs/api';
import { carriedCode, countGuide, dropCarried } from './landing/learn/guideCode';
import { keptProject, markTriedKept, triedSong, waitingTrack } from './landing/triedSong';
import { localForAll, readLocal, shownPrice, TOP_UP_ITEMS, TOP_UPS, type TopUpPack } from './landing/proPrices';
import type { SongTemplate } from './projects/templates';
import { formatNumber, lang, t } from './i18n';
import { rich } from './i18n/rich';
import { appErrorText } from './songs/pageError';

const SCRATCH = 's("bd sd")\n';
const TOPUP_RESEND = 'shawarma.topupResend';
/** The laptop's track list is open (the person opened it): '1'; absent or '0', closed behind "Tracks". */
const TRACKS_OPEN = 'shawarma.tracksOpen';
/** The laptop's right panel last shown, per account (Sounds, Log, History, Downloads; Player and Code are the account's view, on the server). */
const PANEL_KEY = (who: string | null) => `shawarma.panel.${who ?? 'local'}`;
/** More's Code item (not a panel of its own: the track's panel in Code view). */
const CODE_ITEM = 'code-view';
/** More's Player item (a board's track only: its Board is the main view there). */
const PLAYER_ITEM = 'player-view';

/** WebKit: the first tap on Play has to land in the song runtime (client.ts primeOver). Stable, for a ref. */
const primeOver = (el: HTMLElement | null) => getRuntime().primeOver(el);
/** The same for the Player's own round Play (on a phone, the track sheet's: the Play you see first there). */
const primeOverPlayer = (el: HTMLElement | null) => getRuntime().primeOver(el, 'player');
/** And a phone's waiting change: its card plays the change, so its tap can be the one that turns sound on. */
const primeOverChange = (el: HTMLElement | null) => getRuntime().primeOver(el, 'change');

/** `me`: from /api/me; hosted mode adds the account menu, plan limits and the Upgrade flow. */
export function App(props: { me?: Me | null } = {}) {
  const hostedMe = props.me?.mode === 'hosted' ? props.me : null;
  // unsaved drafts are this account's only (another account's on this browser are removed), before any project opens
  useState(() => setDraftOwner(props.me?.user.id ?? null));
  const [billing, setBilling] = useState<BillingStatus | null>(hostedMe?.billing ?? null);
  const refreshBilling = useCallback(() => { if (hostedMe) getBillingStatus().then(setBilling).catch(() => {}); }, [hostedMe]);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  /** Why the upgrade dialog opened, when it was a Pro feature someone reached for (song export). */
  const [upgradeReason, setUpgradeReason] = useState<string | null>(null);
  // Show code (the editor) or the player; a new account chooses once (ViewChoice). A phone does not ask: it never
  // shows the code (the chat, and the track's sheet with its player). Until a choice is made a computer still asks.
  const [showCode, setShowCodeState] = useState(props.me?.showCode ?? !(hostedMe && window.matchMedia(phoneQuery()).matches));
  // the change that just landed (kept by itself), on offer in the one review bar
  const [landedChange, setLandedChange] = useState<LandedChange | null>(null);
  const friendVersions = useFriend();
  // the one card in the chat that asks for a decision now (chat/asks.ts), as the chat reports it
  const [chatAsking, setChatAsking] = useState<Ask | null>(null);
  // a named test's ask card was put off with "Later": for this visit (this page load) only
  const [testLater, setTestLater] = useState(false);
  // the dots in My tracks: tracks with a friend's version not seen yet
  useEffect(() => { if (hostedMe) void friend.loadDots(); }, [Boolean(hostedMe)]);
  const [askView, setAskView] = useState(hostedMe?.showCode === null);
  const chooseView = (on: boolean) => {
    setShowCodeState(on);
    setAskView(false);
    void storeShowCode(on).catch(() => {});
  };
  const [accountOpen, setAccountOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  // no projects (first sign-in, or the last one deleted): the question (projects/AskFirst) instead of the editor
  const [starting, setStarting] = useState(false);
  // "New track": the same question, over the open track
  const [asking, setAsking] = useState(false);
  // a request made the track in this visit: "How do you want to work?" does not come on top of its first reply
  const [asked, setAsked] = useState(false);
  // the track the last request made, as it was made (the simple beat), until its first reply has changed it
  const askedTrack = useRef<{ id: string; code: string; from: string | null } | null>(null);
  // a request whose first reply made nothing: its words go back into the question's box, with why
  const [askBack, setAskBack] = useState<{ id: number; words: string; message: string; upgrade: boolean } | null>(null);
  // the words a daily track's "Make your own from this" brought (/?ask=), for the question's box
  const [askPrefill, setAskPrefill] = useState<{ id: number; words: string; arabic?: ArabicPicks | null } | null>(null);
  const [trashCount, setTrashCount] = useState(0);
  // the chooser's click starts the new song once the editor has it
  const playOnOpen = useRef(false);
  // the welcome-back block (chat/welcomeBack.ts): the track it shows for, in place of that track's chat; null: the chat
  const [welcomeFor, setWelcomeFor] = useState<string | null>(null);
  /**
   * This week's idea (chat/weekIdea.ts): the idea and the track this person made from it. Read when the app opens
   * and again when a screen that shows the chip comes up (a page left open over Monday gets the new idea).
   */
  const [week, setWeek] = useState<WeekNow | null>(null);
  const weekTrack = useRef<{ id: string; place: WeekPlace } | null>(null);
  const weekMaking = useRef(false);
  const loadWeek = () => getWeek().then((w) => { setWeek(w); return w; });
  useEffect(() => { if (asking || starting || welcomeFor) void loadWeek(); }, [asking, starting, welcomeFor]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the offered version a come-back mail's button asked to hear, for the track it opened (chat/land.ts isOffer)
  const [previewOffer, setPreviewOffer] = useState<{ projectId: string; id: string } | null>(null);
  /** What this device stored at the account's last open, read once per page load (undefined: not read yet). */
  const seenBefore = useRef<Seen | null | undefined>(undefined);
  /** The page came back from a payment (a top-up): the person is in the middle of something. */
  const cameFromPayment = useRef(new URLSearchParams(window.location.search).has('topup') || new URLSearchParams(window.location.search).has('took'));
  /** Back from paying for one track ("Take this track with you"): that track's id, read once; it opens instead of the last one. */
  const tookOnLoad = useRef(new URLSearchParams(window.location.search).get('took'));
  // phones (shell/PhoneShell, mock v3): the screen is the chat; the track, its ⋯ list, its code and My tracks open over it
  const phone = usePhone();
  const keyboard = useVisualViewport(phone);
  const [drawerOpen, setDrawerOpen] = useState(false);
  type PhoneScreen = 'track' | 'more' | 'code' | 'tracks' | 'board' | null;
  const [screen, setScreen] = useState<PhoneScreen>(null);
  useEffect(() => { if (!phone) setScreen(null); }, [phone]);
  const tracksButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  /** The track's newest version number (the chat learns it), for its card and sheet. */
  const [version, setVersion] = useState<number | null>(null);
  /** A phone's pause: the place it keeps (a cycle), and where the playback that followed began (the sheet's clock). */
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [playingFrom, setPlayingFrom] = useState<number | null>(null);
  /** Where the playback began: one place for the chat's play bar, its picture of the parts and the track's sheet, and
   * for the laptop's player (the chat's own play, a change that lands or Before / After, starts from the clock again). */
  const playPlace = useState<PlayPlace>({ from: 0, base: 0 });
  /** The place in the chat where the play bar's player draws the picture of the parts (PlayerView `thumb`). */
  const [partsStrip, setPartsStrip] = useState<HTMLElement | null>(null);
  const resumeNext = useRef(false);
  /** How far the sheet's seek shifted what plays now (the clock runs on through a seek). */
  const shift = useRef(0);
  // tablets and small laptops: the sidebar is a drawer too, opened from Songs in the chat's title row
  const narrow = useMedia(narrowQuery());
  const overlaySidebar = phone || narrow;
  const chatSongsButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!overlaySidebar) setDrawerOpen(false); }, [overlaySidebar]);
  const [playing, setPlaying] = useState(false);
  // for the admin's Week 2 table: the first sound heard, the limit card shown, the upgrade box opened (account/moments.ts)
  // the plan limit the billing status reports, the same object until the status changes (the chat's effects compare it)
  const chatLimit = useMemo(() => limitFromStatus(billing), [billing]);
  // a named test's member on its end day: the ask card's words (null for everyone else)
  const testCopy = hostedMe ? testAsk(billing) : null;
  // the test's two moments on an open page: the end day starts (the ask takes the banner's place) and the end itself
  // (the account is Free). The server's clock decides; the page only asks again at those times
  const testEndsAt = hostedMe && billing?.test ? Date.parse(billing.test.endsAt) : NaN;
  useEffect(() => {
    if (!Number.isFinite(testEndsAt)) return;
    const next = [testEndsAt - 24 * 3600e3, testEndsAt].find((at) => at > Date.now());
    if (next === undefined) return;
    const timer = setTimeout(refreshBilling, Math.min(next - Date.now() + 1500, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [testEndsAt, billing?.test?.ask, billing?.plan, refreshBilling]);
  useAccountMoments({ userId: hostedMe?.user.id ?? null, playing, limitCode: chatLimit?.code ?? null, upgradeOpen });
  const plan = billing?.plan ?? hostedMe?.plan ?? 'free';
  // the usage card above "Learn the code" (account/usage.ts), and its ring when the sidebar is folded
  const usage = hostedMe ? usageOf(billing) : null;
  // Free: the week's free changes come back at one moment (Monday 00:00 UTC, billing.freeReplies.renewsAt). A page
  // left open over that moment asks the server again then, and again when it comes back on screen after it (a
  // phone keeps its tab for days, and a hidden page's timers do not run on time): the counter and the limit card
  // follow the new week with no reload
  const freeRenewsAt = hostedMe && plan === 'free' && billing?.freeReplies ? freeRenewal(billing.freeReplies).getTime() : null;
  // (the server's clock decides: a page whose clock runs ahead gets the old week back, and the watch asks again until
  // the renewal time moves; account/billingCopy.ts watchRenewal)
  useEffect(() => {
    if (freeRenewsAt === null) return;
    const watch = watchRenewal(freeRenewsAt, refreshBilling);
    const seen = () => { if (document.visibilityState === 'visible') watch.seen(); };
    document.addEventListener('visibilitychange', seen);
    return () => { watch(); document.removeEventListener('visibilitychange', seen); };
  }, [freeRenewsAt, refreshBilling]);
  // song export (WAV and MP3) is Pro and the trial; Free accounts from before it moved keep it
  const canExport = !hostedMe || plan !== 'free' || hostedMe.limits.canExport !== false;
  // "Take this track with you" (account/TakeTrackWall): a track paid for once downloads on Free too, that track only
  const tracksTaken = (billing ?? hostedMe?.billing)?.tracksTaken;
  const trackOffer = hostedMe ? (billing ?? hostedMe.billing).trackOffer ?? null : null;
  // one rule for every download wall: the track, the track fitted to a video, the parts pack (account/downloadRule.ts)
  // Free: 3 MP3s a month; each download answers with what is left
  const [freeMp3Now, setFreeMp3Now] = useState<FreeMp3 | null>(null);
  const freeMp3 = hostedMe && plan === 'free' && !canExport ? freeMp3Now ?? hostedMe.limits.freeMp3 ?? null : null;
  const downloadRule: DownloadRule = { canExport, tracksTaken, trackOffer: Boolean(trackOffer), freeMp3 };
  const canExportTrack = (id: string | null) => canDownloadTrack(downloadRule, id);
  const canExportMp3 = (id: string | null) => canDownloadMp3(downloadRule, id);
  /**
   * The download wall with the two offers is open (`parts`: opened from the parts pack, which stays Pro: the wall says
   * so); `yoursFor`: the track whose "It is yours" box is open.
   */
  const [takeOpen, setTakeOpen] = useState<false | 'track' | 'parts'>(false);
  const [yoursFor, setYoursFor] = useState<{ id: string; paid: string | null } | null>(null);
  const trialDays = billing?.trialDays ?? hostedMe?.billing.trialDays ?? 7;
  // someone who had the trial (this account or an earlier one with the address) is offered Pro itself
  const trialUsed = Boolean(billing?.trialUsed ?? hostedMe?.billing.trialUsed);
  const upgradeLabel = upgradeAction(trialDays, trialUsed);
  const manageBilling = async () => { const { url } = await openPortal(); window.location.assign(url); };
  const doSignOut = async () => { clearAllDrafts(); await signOut(); window.location.assign('/'); };
  const editor = useRef<EditorHandle>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [initial, setInitial] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [hasSelection, setHasSelection] = useState(false);
  const [pickedSound, setPickedSound] = useState<{ code: string; id: number } | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [offline, setOffline] = useState(false);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => { if (settingsOpen) refreshBilling(); }, [settingsOpen, refreshBilling]);
  // top-ups: the message that hit the limit waits in this tab while the person pays, then goes out by itself
  const [autoSend, setAutoSend] = useState<{ id: number; text: string; projectId?: string; intent?: BoardIntent; at?: number; arabic?: ArabicPicks } | null>(null);
  const [topUpWaiting, setTopUpWaiting] = useState<{ projectId: string; text: string } | null>(null);
  const topUp = async (pack: TopUpPack, pending: string) => {
    try {
      if (projectId && pending.trim()) sessionStorage.setItem(TOPUP_RESEND, JSON.stringify({ projectId, text: pending }));
      // the currency of the price the button shows (riyals for a visitor in Saudi Arabia when the pack has them)
      const { url } = await startTopUp(pack, window.location.pathname, shownPrice(`topup-${pack}`, 0, localForAll(readLocal(billing?.local), TOP_UP_ITEMS)).currency);
      window.location.assign(url);
    } catch (e) { sessionStorage.removeItem(TOPUP_RESEND); setNotice(appErrorText(e)); }
  };
  // back from paying for one track (?took=<track>): the provider's webhook unlocks it, a few seconds after the
  // return at the latest. Nothing here unlocks anything: the page only asks the server until the track is in
  // `tracksTaken`, then shows "It is yours" with the two downloads.
  useEffect(() => {
    const took = tookOnLoad.current;
    if (!hostedMe || !took) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('took');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    let stopped = false;
    void (async () => {
      for (let i = 0; i < 15 && !stopped; i++) {
        const s = await getBillingStatus().catch(() => null);
        if (s) setBilling(s);
        if (s?.tracksTaken?.includes(took)) {
          const receipt = (await getTrackReceipts().catch(() => [])).find((r) => r.slug === took && !r.refunded);
          let started: string | null = null;
          try { started = window.sessionStorage.getItem(TAKE_STARTED); window.sessionStorage.removeItem(TAKE_STARTED); } catch { /* no storage */ }
          // counted once, in the tab that went to pay
          if (started === took) track('take-track-paid', receipt ? { currency: receipt.currency } : {});
          if (!stopped) setYoursFor({ id: took, paid: receipt ? paidText(receipt.currency, receipt.amount) : null });
          return;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      if (!stopped) setNotice(t('account.take.pending'));
    })();
    return () => { stopped = true; };
  }, [hostedMe]);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!hostedMe || url.searchParams.get('topup') !== 'done') return;
    url.searchParams.delete('topup');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    let waiting: { projectId: string; text: string } | null = null;
    try { waiting = JSON.parse(sessionStorage.getItem(TOPUP_RESEND) ?? 'null'); } catch { /* none */ }
    sessionStorage.removeItem(TOPUP_RESEND);
    // Polar's order.paid can land a few seconds after the redirect: ask again until the top-up shows
    let stopped = false;
    void (async () => {
      for (let i = 0; i < 15 && !stopped; i++) {
        const s = await getBillingStatus().catch(() => null);
        if (s) setBilling(s);
        if (s && (s.topUpLeftUsd ?? 0) > 0) { if (waiting) setTopUpWaiting(waiting); return; }
        await new Promise((r) => setTimeout(r, 2000));
      }
      if (!stopped) setNotice(t('studio.app.topUpPending'));
    })();
    return () => { stopped = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!topUpWaiting || projectId !== topUpWaiting.projectId) return;
    setAutoSend({ id: Date.now(), text: topUpWaiting.text });
    setTopUpWaiting(null);
  }, [topUpWaiting, projectId]);
  const loadSettings = () => getSettings().then(setSettings).catch(() => {});
  const [smallCopy, setSmallCopy] = useState(false);
  const [clipMark, setClipMark] = useState(true);
  // the credit line in a download's tags (on by default; only a paid plan may turn it off, the server decides again)
  const [creditLine, setCreditLine] = useState(true);
  const [clipping, setClipping] = useState(false);
  const scratchDirty = useRef(false);
  // code as last loaded from / saved to the server; the editor is dirty when it differs
  const savedCode = useRef<string | null>(null);
  /** Shawarma's change is in the editor (being written or reviewed): not the person's edit, so no draft. */
  const writingNow = () => { const v = editor.current?.getView(); return Boolean(v && isWriting(v)); };
  const isDirty = () => savedCode.current !== null && (editor.current?.getCode() ?? code) !== savedCode.current;
  // unsaved edits are kept per project in localStorage (drafts.ts) while they differ from the saved code
  const projectRef = useRef<string | null>(null);
  const [draftOffer, setDraftOfferState] = useState<{ projectId: string; draft: Draft } | null>(null);
  const draftOfferRef = useRef(draftOffer);
  const setDraftOffer = (o: typeof draftOffer) => { draftOfferRef.current = o; setDraftOfferState(o); };
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushDraft = () => {
    if (draftTimer.current) { clearTimeout(draftTimer.current); draftTimer.current = null; }
    const id = projectRef.current;
    if (!id || savedCode.current === null || !editor.current) return;
    syncDraft(id, editor.current.getCode(), savedCode.current, { keepWhenClean: draftOfferRef.current?.projectId === id });
  };
  const scheduleDraft = () => {
    if (draftTimer.current) clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(flushDraft, 400);
  };
  useEffect(() => {
    const flush = () => flushDraft();
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);
  const confirmDiscard = () => {
    if (!isDirty()) return true;
    if (!window.confirm(t('studio.app.discardConfirm'))) return false;
    if (draftTimer.current) { clearTimeout(draftTimer.current); draftTimer.current = null; }
    if (projectRef.current) clearDraft(projectRef.current);
    return true;
  };
  // dialogs: new project (template or import), rename, delete
  type DialogState = { kind: 'new'; mode: NewProjectMode } | { kind: 'rename'; id: string } | { kind: 'delete'; id: string } | null;
  const [dialog, setDialog] = useState<DialogState>(null);
  // Projects (folders of songs): the dialog, the list for the sidebar's Move menu, and the project a New chat goes into
  const [projectsOpen, setProjectsOpen] = useState<{ id: string | null } | null>(null);
  const [groups, setGroups] = useState<SongGroup[]>([]);
  const newChatGroup = useRef<string | null>(null);
  const refreshGroups = () => { listGroups().then(setGroups).catch(() => {}); };
  useEffect(refreshGroups, []);
  /** History > New track from this: a new track with that version's code, in the same album. */
  const forkVersion = (forkCode: string, v: VersionMeta) => safely(async () => {
    const base = current?.name ?? t('studio.track');
    let created: ProjectSummary | null = null;
    for (let n = 0; n < 20 && !created; n++) {
      const name = `${base} (${v.name}${n ? ` ${n + 1}` : ''})`.slice(0, 100);
      created = await createProject(name, forkCode).catch((e) => { if (e instanceof ServerError && e.code === 'project_limit') throw e; return null; });
    }
    if (!created) throw new Error(t('studio.app.forkNameFailed'));
    if (current?.groupId) await moveToGroup(created.id, current.groupId).catch(() => {});
    flushDraft();
    await openProject(created.id, await listProjects());
    refreshGroups();
    setNotice(t('studio.app.forkStarted', { name: created.name, version: versionLabel(v) }));
  });
  const pinTrack = (id: string, pinned: boolean) => safely(async () => { setProjects(await pinProject(id, pinned)); });
  const moveSong = (id: string, groupId: string | null, albumName?: string) => safely(async () => {
    setProjects(await moveToGroup(id, groupId));
    refreshGroups();
    setNotice(groupId ? t('studio.app.movedTo', { album: albumName ?? groups.find((g) => g.id === groupId)?.name ?? t('studio.app.theAlbum') }) : t('studio.app.removedFromAlbum'));
  });
  // Move to album… (MoveDialog): the track it is for
  const [moveFor, setMoveFor] = useState<string | null>(null);
  // bumps when versions or exports change, so the History and Exports tabs reload
  const [historyRev, setHistoryRev] = useState(0);
  const [exportsRev, setExportsRev] = useState(0);
  const [rangeChoice, setRangeChoice] = useState<RangeChoice>(DEFAULT_RANGE);
  // the server's slash commands (its list can depend on the plan)
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  useEffect(() => { void listCommands().then(setCommands); }, [hostedMe?.plan]);
  const exportOpts = useRef<HTMLDetailsElement>(null);
  useDismissableDetails(exportOpts);

  const { report, inspected, offline: inspectOffline } = useInspect(code, 600, projectId);
  // a change on offer (Player): its own sections, so After draws the proposed song (PlayerView)
  // the track as it was before that change: the player draws the change against it (its New / Changed marks)
  const beforeInspect = useInspect(landedChange?.beforeCode ?? null, 150, projectId);
  // this week's track is made: the first change of the track the week's chip started has landed (counted once)
  useEffect(() => {
    const made = weekTrack.current;
    if (!landedChange?.fresh || !made || made.id !== projectId) return;
    weekTrack.current = null;
    track('week-idea-made', { place: made.place });
  }, [landedChange?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  // the project whose stored chat came in (ChatPanel): the computer's player paints its parts once it and the maps are in
  const [chatSettled, setChatSettled] = useState<string | null>(null);
  const [notice, setNoticeText] = useState('');
  // a notice shows in the Code tab's status line; on any other tab it pops up as a toast instead (only one of the
  // two is on the page at a time), and it is kept in the Console tab. A phone always toasts: no status line there.
  const tabRef = useRef('code');   // the song tab on screen, 'chat' while a phone shows the chat
  /** The status line's notice; also kept in the Console tab (failures there as errors). */
  const setNotice = useCallback((m: string) => {
    setNoticeText(m);
    logNotice(m);
    if (tabRef.current !== 'code') toasts.show(m, isFailureNotice(m) ? 'error' : 'notice');
  }, []);
  /** An error from playing or a widget: notice, and a console error that links to its line. */
  const reportError = (e: unknown) => {
    const message = note(e);
    setNoticeText(message);
    if (tabRef.current !== 'code') toasts.show(message, 'error');
    const at = e instanceof RuntimeError && e.line ? { line: e.line, col: e.col } : {};
    consoleStore.push({ kind: 'error', source: 'eval', message, ...at });
  };
  // layout: sidebar shown, the song panel's width (kept between visits), the active song tab A laptop opens on two
  // panels: the chat and the track. The track list waits behind "Tracks" (its closed state) until the person opens it;
  // then it stays open for them (a key of its own: the old one said "open" for everyone)
  const [sidebarOpen, setSidebar] = useState(() => localStorage.getItem(TRACKS_OPEN) === '1');
  useEffect(() => { localStorage.setItem(TRACKS_OPEN, sidebarOpen ? '1' : '0'); }, [sidebarOpen]);
  const [workWidth, setWorkWidthState] = useState(() => Number(localStorage.getItem('shawarma.workWidth')) || Math.round(Math.max(520, window.innerWidth * 0.53)));
  const [splitSounds, setSplitSoundsState] = useState(() => localStorage.getItem('shawarma.splitSounds') === '1');
  const [soundsShare, setSoundsShareState] = useState(() => Number(localStorage.getItem('shawarma.soundsShare')) || 0.5);
  const setSoundsShare = useCallback((f: number) => { setSoundsShareState(f); localStorage.setItem('shawarma.soundsShare', f.toFixed(3)); }, []);
  const toggleSplitSounds = () => {
    const on = !splitSounds;
    setSplitSoundsState(on);
    localStorage.setItem('shawarma.splitSounds', on ? '1' : '0');
    if (on && tab === 'sounds') choosePanel('code');
  };
  // a phone has Sounds as a view of its own, so never under the code there
  const soundsBelow = splitSounds && !phone;
  const setWorkWidth = useCallback((w: number) => { setWorkWidthState(w); localStorage.setItem('shawarma.workWidth', String(Math.round(w))); }, []);
  // the right panel on a laptop: 'code' (the track: the player, or the code in Code view) or one of the tools from
  // More. The last one the person chose comes back at the next visit (kept per account on this browser)
  const panelKey = PANEL_KEY(props.me?.user.id ?? null);
  const [tab, setTab] = useState(() => { try { return localStorage.getItem(panelKey) ?? 'code'; } catch { return 'code'; } });
  /** A panel the person chose (More's items, the Player / Code button back): shown, and kept for the next visit. */
  const choosePanel = (id: string) => { setTab(id); try { localStorage.setItem(panelKey, id); } catch { /* no storage */ } };
  // the game-night board (board/): a track with scenes gets a Board panel (laptop) or a Board screen (phone). A set that
  // was just made (or opened) shows its board first: on a laptop it is the track panel's main view for that track, with
  // the Player and the tools in More and "‹ Board" as the way back (not kept as the person's panel: a board's own)
  const scenes = useScenes(code, projectId, landedChange);
  const boardButton = useRef<HTMLButtonElement>(null);
  const [chatDraft, setChatDraft] = useState<{ text: string; id: number } | null>(null);
  useEffect(() => { if (scenes.length > 0) setTab('board'); else setTab((x) => (x === 'board' ? 'code' : x)); }, [scenes.length > 0, projectId]);
  // a phone has no status line: its notices are toasts
  const shownTab = phone ? 'chat' : tab;
  tabRef.current = shownTab;
  /** Brings a song tab to the front. */
  const showTab = (id: string) => choosePanel(id);
  // back on the Code tab the status line has the notice: no toast on top of it
  useEffect(() => { if (shownTab === 'code' && !phone) { const shown = toasts.get(); if (shown) toasts.dismiss(shown.id); } }, [shownTab, phone]);

  const safely = async (fn: () => Promise<unknown> | unknown) => {
    try { await fn(); } catch (e) { reportError(e); }
  };
  const runSelection = () => safely(async () => {
    const e = editor.current!;
    const src = e.getCode();
    const sel = e.getSelection();
    if (sel.to <= sel.from) { setNotice(''); await e.play(); return; }   // nothing selected: Run all
    const snapped = snapToExpression(src, e.getSelection());
    if (!snapped) { setNotice(t('studio.app.selectExpression')); return; }
    setNotice(t('studio.app.running', { code: snapped.text.slice(0, 60) }));
    await e.play(soloProgram(src, snapped), { from: snapped.from, to: snapped.to });
  });

  useEffect(() => {
    if (import.meta.env.DEV) {   // e2e hooks
      (window as any).__editor = editor;
      (window as any).__analyse = (c: string, from: number, to: number) => analyseRange(editor.current!, c, from, to);
    }
  }, []);

  const note = (e: unknown) => {
    if (e instanceof OfflineError) setOffline(true);
    return appErrorText(e);
  };

  /** Loads a project's code into the editor (or sets initial code if the editor isn't mounted yet). */
  const openProject = async (id: string, list?: ProjectSummary[]) => {
    // another song: the one playing stops
    if (id !== projectRef.current) { editor.current?.stop(); setPausedAt(null); setPlayingFrom(null); }
    const p = await getProject(id);
    if (list) setProjects(list);
    if (draftTimer.current) { clearTimeout(draftTimer.current); draftTimer.current = null; }
    setProjectId(id);
    projectRef.current = id;
    savedCode.current = p.code;
    // an unsaved buffer left from last time (tab closed, crash) is offered back, not applied silently
    const draft = loadDraft(id, p.code);
    setDraftOffer(draft ? { projectId: id, draft } : null);
    setRangeChoice(DEFAULT_RANGE);
    if (editor.current) editor.current.setCode(p.code); else { setInitial(p.code); setCode(p.code); }
  };
  const startChooser = () => {
    setProjects([]);
    setStarting(true);
    listTrash().then((trash) => setTrashCount(trash.projects.length)).catch(() => setTrashCount(0));
  };
  /** The track made before signing up (landing/tryBox.ts): now the first project of this account, with a way to share it. */
  const takeTried = async (id: string, list: ProjectSummary[], play: boolean) => {
    // Kept here already (the laptop's link, then "Keep it here instead" on the phone with the same address): that project
    const already = await keptProject(id);
    // only this browser's own track plays at once; one from someone else's link waits for Play
    playOnOpen.current = play;
    if (already && list.some((p) => p.id === already)) {
      await openProject(already, list);
    } else {
      const tried = await triedSong(id);
      const created = await createProject(starterName(tried.name, list.map((p) => p.name)), tried.code);
      void markTriedKept(id, created.id);
      await openProject(created.id, await listProjects());
    }
    // and a way to share it right away: its own page to post or send (songs/ShareDialog)
    toasts.show(t('studio.app.triedSaved'), 'notice', { label: t('studio.app.shareIt'), run: () => { if (phone) void shareLink(); else setShareOpen(true); } });
  };
  const bootstrap = async () => {
    const list = await listProjects();
    // from a guide's Open in Shawarma (/open): that song as a new project, not played until you press Play
    const asked = takeOpenRequest();
    // the weekly mail's button: the week its link page handed over (once; null on any other open)
    let session: Storage | null = null;
    try { session = window.sessionStorage; } catch { /* blocked */ }
    const weekAsk = takeWeekAsk(session);
    void loadWeek();
    // every open is remembered on this device (a day and a time), also one by a link: the person has been here today
    const who = props.me?.user.id ?? null;
    if (who && seenBefore.current === undefined) {
      let storage: Storage | null = null;
      try { storage = window.localStorage; } catch { /* blocked */ }
      seenBefore.current = takeSeen(who, new Date(), storage);
    }
    let failed = '';
    if (asked) {
      try {
        if ('share' in asked) {
          // Remix from a song page: the server copies the shared song into this account
          const copy = await remixSong(asked.share, asked.version);
          playOnOpen.current = true;
          await openProject(copy.id, await listProjects());
          setNotice(t('studio.app.remixed', { name: copy.name }));
          if (takeGameAsk()) openGameSheet(copy.id, copy.name);
          return;
        }
        if ('song' in asked) {
          // a song of this account, from an agent's "open in the app" link (the agent API's app_url)
          if (list.some((p) => p.id === asked.song)) {
            // a come-back mail's button: the track opens with its offered new version playing as a preview
            if (asked.version) setPreviewOffer({ projectId: asked.song, id: asked.version });
            await openProject(asked.song, list);
            if (takeGameAsk()) openGameSheet(asked.song, list.find((p) => p.id === asked.song)!.name);
            if (weekAsk) await weekFromMail(weekAsk);
            return;
          }
          if (!list.length) startChooser(); else await openProject(list[0].id, list);
          // from the weekly mail, and the person's own track is gone since: the week's track is still made
          if (weekAsk) await weekFromMail(weekAsk); else setNotice(t('studio.app.notInAccount'));
          return;
        }
        if ('try' in asked) {
          await takeTried(asked.try, list, triedPlaysOnOpen(asked.try, await waitingTrack()));
          return;
        }
        if ('guide' in asked) {
          // the code typed in a guide's live editor: a new track, not played until asked. It waits in this browser until the
          // server has saved it, so a refused save (a limit) loses nothing
          const code = carriedCode();
          if (code === null) {
            // signed in in another browser than the one it was typed in, or taken already
            if (!list.length) startChooser(); else await openProject(list[0].id, list);
            setNotice(t('learn.live.notHere'));
            return;
          }
          const made = await createProject(starterName(t('learn.change.guideBeat'), list.map((p) => p.name)), code);
          dropCarried();
          countGuide('guide-carry');
          await openProject(made.id, await listProjects());
          setNotice(t('studio.app.created', { name: made.name }));
          return;
        }
        const created = await createProject(starterName(asked.name, list.map((p) => p.name)), asked.code);
        await openProject(created.id, await listProjects());
        setNotice(t('studio.app.created', { name: created.name }));
        return;
      } catch (e) {
        if (e instanceof OfflineError) throw e;
        // the plan's project limit: the server's words, as the New project dialog shows them
        failed = e instanceof ServerError && ['project_limit', 'remix_off', 'not_found'].includes(e.code ?? '') ? appErrorText(e) : (note(e), t('studio.app.createFailed', { error: serverErrorText(e) }));
      }
    }
    // the daily track's "Make your own from this" (/?ask=<words>, landing/askPrefill.ts): the question with its words in
    // the box, ready to make (nothing is made by itself); over the last track when there is one
    const askWords = asked ? null : askParam(window.location.search, window.location.hash);
    if (askWords) {
      // a track made in Arabic mode brings its picks too (&arabic=): the question opens with the mode on and those picks
      const arabicPicks = arabicAskParam(window.location.search);
      window.history.replaceState(null, '', withoutAsk(window.location.pathname, window.location.search, window.location.hash));
      setAskPrefill({ id: Date.now(), words: askWords, arabic: arabicPicks });
      playOnOpen.current = false;
      if (!list.length) startChooser();
      else { await openProject(list[0].id, list); setAsking(true); }
      return;
    }
    if (!list.length) {
      // an empty account, signed in some other way than Keep (the header's Sign in): the track this phone made comes along
      const waiting = asked ? null : await waitingTrack();
      if (waiting) {
        try { await takeTried(waiting, list, true); return; } catch (e) {
          if (e instanceof OfflineError) throw e;
          /* gone or refused: the chooser, as for anyone else */
        }
      }
      playOnOpen.current = false;
      startChooser();
    } else {
      // a plain open of the app: the last track worked on. On the first open of a new day the welcome-back block
      // takes its chat's place (never after a link, also one that failed, or a payment's return)
      const back = opensWithWelcome({ now: new Date(), signedIn: Boolean(who), seen: seenBefore.current ?? null, tracks: list, byLink: Boolean(asked) || cameFromPayment.current });
      // back from paying for a track: that track, not the last one worked on
      const first = list.find((p) => p.id === tookOnLoad.current) ?? list[0];
      await openProject(first.id, list);
      if (back) setWelcomeFor(first.id);
      if (someoneAsked() || startCardAsked()) setAsking(true);   // "Make one for someone" on a shared page, "Make a board" on the home page: the question screen on that card
    }
    if (failed) setNotice(failed);
  };
  /** The track that is a copy of a ready track from the styles wall, and that track's name (this visit only). */
  const [copyOf, setCopyOf] = useState<{ id: string; name: string } | null>(null);
  /** From the chooser: a project from the template (named after it), opened and played. */
  const startFrom = async (tpl: SongTemplate, copy = false) => {
    let created: ProjectSummary;
    try {
      created = await createProject(starterName(tpl.name, projects.map((p) => p.name)), tpl.code);
    } catch (e) {
      if (e instanceof ServerError && e.code === 'project_limit') throw e;   // the server's words, and the way to Pro
      note(e); throw new Error(t('studio.app.createFailed', { error: serverErrorText(e) }));
    }
    // WebKit (every iPhone browser): the chooser's tap cannot start the song runtime's sound (another site), so
    // trying only brought up "Tap to turn on sound". A phone opens the chat instead, and its Play (laid under the
    // runtime, primeOver) sounds on the first tap; elsewhere the tap plays it at once.
    if (!(phone && isWebKitOnly(navigator.userAgent))) playOnOpen.current = true;
    if (projectId) flushDraft();   // from "New track": the open track's unsaved edits stay as its draft
    await openProject(created.id, await listProjects());
    setStarting(false);
    setAsking(false);
    // the styles wall's "Make it mine": the copy's empty chat says what it is a copy of, with changes to tap
    setCopyOf(copy ? { id: created.id, name: tpl.name } : null);
    // a phone's chat shows the new track's card: no notice on top of it (nor on the copy's own line)
    if (!phone && !copy) setNotice(t('studio.app.created', { name: created.name }));
  };
  /**
   * From the question (a typed request or an idea): a new track named after the words, opened, and the words sent
   * to its chat by themselves. The first reply makes the track: the chat waits with words and a clock, and the
   * finished change is kept and played (chat/land.ts). The track starts as the simple beat; while the reply is
   * written a starter groove plays, then the reply's parts as they are ready (chat/useFastSound.ts). It costs what any reply costs (on Free: one of the free changes).
   */
  const askFor = async (words: string, intent?: BoardIntent, from?: { week: WeekNow; place: WeekPlace }, named?: string, arabic?: ArabicPicks): Promise<string | void> => {
    const askedAt = Date.now();   // the tap: the time to first sound counts from here (chat/fast.ts)
    // nothing left to answer with (the free changes are used, or the plan's limit): the way to more, and no track is made
    const limit = hostedMe ? limitFromStatus(billing) : null;
    if (limit) {
      if (!limit.canUpgrade) throw new Error(limit.message);
      setUpgradeReason(limit.message);
      setUpgradeOpen(true);
      return;
    }
    const blank = blankFor();
    // named after the words; this week's track after the idea itself ("A beat for rain")
    const base = (named ?? (from ? weekTrackName(from.week) : words)).replace(/\s+/g, ' ').trim().slice(0, 60).trim();
    let created: ProjectSummary;
    try {
      const name = starterName(/[\p{L}\p{N}]/u.test(base) ? base : blank.name, projects.map((p) => p.name));
      // this week's track is made by its own route: marked as the week's as it is made, and not counted in the
      // plan's number of tracks (Free keeps 3 of its own plus one per weekly idea)
      created = from ? (await makeWeekProject(from.week.week, name, blank.code)).project : await createProject(name, blank.code);
    } catch (e) {
      if (e instanceof ServerError && e.code === 'project_limit') throw e;   // the server's words, and the way to Pro
      // made already (another tab), or the week ended while the page was open: the chip follows the server, nothing is made
      if (from && e instanceof ServerError && (e.code === 'made' || e.code === 'stale')) { void loadWeek(); return; }
      note(e); throw new Error(t('studio.app.createFailed', { error: serverErrorText(e) }));
    }
    if (projectId) flushDraft();
    askedTrack.current = { id: created.id, code: blank.code, from: projectId };
    setAskBack(null);
    const group = newChatGroup.current;
    newChatGroup.current = null;
    if (group) { await moveToGroup(created.id, group).catch(() => {}); refreshGroups(); }
    playOnOpen.current = false;
    await openProject(created.id, await listProjects());
    setStarting(false);
    setAsking(false);
    setAsked(true);
    // Arabic mode: the picks' precise words after the person's (the track is named after theirs), and the picks
    setAutoSend({ id: Date.now(), text: arabic ? withArabicWords(words, arabic, lang()) : words, projectId: created.id, at: askedAt, ...(intent ? { intent } : {}), ...(arabic ? { arabic } : {}) });
    if (from) {
      // this week's track: the chip's place shows it from now (the mark goes with the track if the first reply
      // makes nothing and the track is removed)
      weekTrack.current = { id: created.id, place: from.place };
      setWeek((w) => (w && w.week === from.week.week ? { ...w, made: { id: created.id, name: created.name } } : w));
    }
    return created.id;
  };
  /** A tap on the week's chip (or the weekly mail's button): a new track from its words, as an idea's tap. */
  const makeWeekTrack = async (place: WeekPlace, now: WeekNow | null = week) => {
    // one at a time: a second tap while the track is being made makes no second track
    if (!now || now.made || weekMaking.current) return;
    weekMaking.current = true;
    track('week-idea-tap', { place });
    try { await askFor(weekRequest(now), undefined, { week: now, place }); } finally { weekMaking.current = false; }
  };
  /**
   * The weekly mail's button brought the person here (the link's page handed the week over, chat/weekIdea.ts): this
   * week's track is made now, once. Already made: that track opens. Another week's mail: nothing more (the track is open).
   */
  const weekFromMail = async (asked: string) => {
    const now = await loadWeek();
    if (!now || now.week !== asked) return;
    if (now.made) { if (now.made.id !== projectRef.current) await openProject(now.made.id); return; }
    await makeWeekTrack('mail', now);
  };
  /** "Your track for this week": opens it (on the block of that same track, the block just goes). */
  const openWeekTrack = () => {
    const id = week?.made?.id;
    if (!id) return;
    setWelcomeFor(null);
    setAsking(false);
    if (id !== projectId) void safely(() => openProject(id));
  };
  /**
   * The first reply to a request from the question failed or was refused, with no change and not a word written:
   * the track it was to write is still the simple beat under the request's name. It is removed for good (it would
   * count as one of Free's projects), and the person is back on the question with their words in the box. A reply
   * in words (a question back, an explanation) is a reply: the track and its chat stay, as on any track.
   * Only while nothing else was done to the track: it is the one on screen, with the code it was made with.
   */
  const askMadeNothing = (sent: { text: string; projectId?: string }, why: { message: string; canUpgrade: boolean }) => safely(async () => {
    const made = askedTrack.current;
    if (!made || made.id !== sent.projectId || projectRef.current !== made.id) return;
    askedTrack.current = null;
    const now = editor.current?.getCode() ?? savedCode.current;
    if (now !== made.code || savedCode.current !== made.code) return;
    let list: ProjectSummary[];
    try {
      await deleteProject(made.id);
      // for good, not into the trash: it was never the person's track
      const gone = (await listTrash().catch(() => null))?.projects.filter((p) => p.slug === made.id).sort((a, b) => b.trashedAt.localeCompare(a.trashedAt))[0];
      if (gone) await deleteForever(gone.uuid).catch(() => {});
      clearDraft(made.id);
      list = await listProjects();
    } catch { return; }   // it stays, as before
    setAsked(false);
    setAutoSend(null);
    if (weekTrack.current?.id === made.id) { weekTrack.current = null; void loadWeek(); }
    setAskBack({ id: Date.now(), words: sent.text, message: why.message, upgrade: why.canUpgrade });
    savedCode.current = null;
    if (!list.length) {
      editor.current?.stop();
      setProjectId(null);
      projectRef.current = null;
      startChooser();
      return;
    }
    // back to the track that was open before (or the latest one), with the question over it
    await openProject(list.some((p) => p.id === made.from) ? made.from! : list[0].id, list);
    setAsking(true);
  });
  // one runtime document per track: another track's code (a remix, say) never runs next to this one's
  useEffect(() => { getRuntime().forSong(projectId ?? ''); }, [projectId]);
  // another track is opened: the welcome-back block was for the first one only
  useEffect(() => { setWelcomeFor((w) => (w && projectId && w !== projectId ? null : w)); }, [projectId]);
  useEffect(() => {
    if (!playOnOpen.current || !projectId || !editor.current) return;
    playOnOpen.current = false;
    if (phone && getRuntime().soundNeedsTap()) return;   // an iPhone: its first tap on Play starts it, never the grey layer
    void safely(() => editor.current!.play());
  }, [projectId, initial]);

  // first sound fast: the chat plays a starter and the reply's parts through the player's bar-line swap; the play
  // line counts from the code's own start (`origin` on the runtime's clock)
  const placeNow = useRef(playPlace[0]);
  placeNow.current = playPlace[0];
  const fastSounding = useRef<(() => string | null) | null>(null);
  const fastPlayer = useMemo<FastPlayer>(() => ({
    sounding: fastSounding,
    swap: async (c, restart) => {
      if (tableSounds()) throw new Error('the game table plays');   // (a table begun while a reply was on its way)
      // more parts of the track that plays: it plays on from the place the play line shows (the track is `by` cycles
      // ahead of the runtime's clock: a seek, or a start at a bar line, put it there)
      const was = placeNow.current;
      const by = restart ? 0 : was.from - was.base;
      const ev = await editor.current!.swap(c, restart, by);
      // a new start: at the bar line `at` (a starter, or the track taking the starter's place), or from silence
      const place = restart ? { from: 0, base: ev.at } : ev.at === 0 ? { from: by, base: 0 } : was;
      shift.current = place.from - place.base;   // a phone's pause counts the place with it
      if (place === was) return;
      setPausedAt(null); setPlayingFrom(null);
      placeNow.current = place;
      playPlace[1](place);
    },
    // the game table is not the track: parts of a reply played as they are written would take its place
    isPlaying: () => (editor.current?.isPlaying() ?? false) && !tableSounds(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);
  // Shawarma's change is kept by itself and plays as soon as it lands (phone and laptop), with the review bar
  // (ChangeStrip). One found in the stored chat (the reply finished while the page was away) waits for a tap, and so
  // does one while the sound is still locked (an iPhone before its first tap: playing then would only bring up
  // "Tap to turn on sound"; the bar says "Tap to hear it")
  const autoPlayed = useRef<string | null>(null);
  useEffect(() => {
    if (!landedChange || autoPlayed.current === landedChange.id) return;
    autoPlayed.current = landedChange.id;
    // while the game table plays, a new version waits for a tap: nothing stops in the middle of a game
    if (landedChange.fresh && !getRuntime().soundNeedsTap() && !tableSounds()) landedChange.after();
  }, [landedChange?.id]);

  // settings (has a key? fake AI?) decide whether chat is usable; reload when the server comes back
  useEffect(() => { if (!offline) void loadSettings(); }, [offline]);

  // check results in the console: replaced as a set by each new check
  useEffect(() => {
    if (!report) return;
    consoleStore.replaceSource('inspect', report.issues.map((i) => ({
      kind: i.kind === 'eval_error' ? 'error' as const : 'warning' as const,
      message: i.message,
      ...(errorLocation(i.message) ?? {}),
    })));
  }, [report]);

  // the remembered audio output device (Settings → Audio)
  useEffect(() => restoreOutput((m) => setNotice(t('studio.app.audioOutput', { message: m }))), []);
  useEffect(() => restoreVolume(), []);

  // the song navigated the runtime away: it was reset and reloaded, playback stopped
  useEffect(() => getRuntime().on('reloaded', () => setNotice(t('studio.app.runtimeReloaded'))), []);

  useEffect(() => {
    bootstrap().then(() => setOffline(false)).catch((e) => {
      // server down: mount the editor on a local scratch buffer; Save/Export/chat stay disabled
      note(e);
      setOffline(true);
      setInitial(SCRATCH); setCode(SCRATCH);
    });
  }, []);

  // while offline, poll the server every 10 s; clear the banner when it answers
  useEffect(() => {
    if (!offline) return;
    const poll = setInterval(() => {
      listProjects().then(async (list) => {
        if (!projectId) {
          if (scratchDirty.current) { setProjects(list); setNotice(t('studio.app.serverBack')); return; }
          await bootstrap();
        }
        setOffline(false);
      }).catch(() => {});
    }, 10_000);
    return () => clearInterval(poll);
  }, [offline, projectId]);

  const switchProject = (id: string) => safely(async () => {
    if (id === projectId || !confirmDiscard()) return;
    await openProject(id);
    setNotice('');
  });
  const renameProjectById = (id: string) => {
    if (projects.some((p) => p.id === id)) setDialog({ kind: 'rename', id });
  };
  const doRename = async (id: string, name: string) => {
    const renamed = await renameProject(id, name);   // errors show in the dialog
    setProjects(await listProjects());
    setDialog(null);
    setNotice(t('studio.app.renamed', { name: renamed.name }));
  };
  // no discard question: the open project's unsaved edits stay as its draft and are offered back later
  // "New track" asks what to hear (projects/AskFirst); its "Start from a ready track" is the New track box. Import,
  // and a chat that cannot answer (local mode with no key), go to the box at once.
  const chatOff = settings !== null && !chatReady(settings);
  const newProject = (mode: NewProjectMode = 'template') => { if (mode === 'template' && !chatOff) setAsking(true); else setDialog({ kind: 'new', mode }); };
  const doCreate = async (name: string, code: string) => {
    let created: ProjectSummary;
    try {
      created = await createProject(name, code);
    } catch (e) {
      const m = note(e);
      if (e instanceof ServerError && e.code === 'project_limit') throw new Error(m);
      // the name taken: told by the server's own words or its 409 (read from the error, not from the words shown)
      const taken = e instanceof ServerError && (e.status === 409 || /exist|already/i.test(e.message));   // raw-ok: a comparison
      throw new Error(taken ? t('studio.app.nameTaken', { name }) : t('studio.app.createFailed', { error: m }));
    }
    setDialog(null);
    flushDraft();
    const group = newChatGroup.current;
    newChatGroup.current = null;
    if (group) { await moveToGroup(created.id, group).catch(() => {}); refreshGroups(); }
    await openProject(created.id, await listProjects());
    setNotice(t('studio.app.created', { name: created.name }));
  };
  const duplicate = (id: string) => safely(async () => {
    const copy = await duplicateProject(id);
    setProjects(await listProjects());
    setNotice(t('studio.app.duplicated', { name: copy.name }));
  });
  const doDelete = (id: string) => safely(async () => {
    setDialog(null);
    const name = projects.find((p) => p.id === id)?.name ?? id;
    await deleteProject(id);
    clearDraft(id);
    let list = await listProjects();
    if (id === projectId) {
      // the open project went: open the most recent other one, or the chooser when it was the last
      savedCode.current = null;
      if (!list.length) {
        editor.current?.stop();
        setProjectId(null);
        projectRef.current = null;
        startChooser();
      } else {
        await openProject(list[0].id, list);
      }
    } else {
      setProjects(list);
    }
    setNotice(t('studio.app.movedToTrash', { name }));
  });
  const reveal = (id: string) => safely(async () => { await revealInFinder(id); });
  /**
   * After any save (the Save button, /save, and the chat's accept and revert): the saved code, no draft, the History
   * tab, and the track list read again, so its order and each track's last save are the server's.
   */
  const afterSave = (c: string) => {
    savedCode.current = c;
    setDraftOffer(null);
    flushDraft();
    setHistoryRev((n) => n + 1);
    void listProjects().then(setProjects).catch(() => {});
  };
  // the player's tap controls (player/trackTaps.ts): one object for the app's life, over what is current at each tap
  const [ownVersion, setOwnVersion] = useState<VersionMeta | null>(null);
  const tapsHost = {
    projectId: () => projectRef.current,
    getCode: () => editor.current?.getCode() ?? code,
    setCode: (c: string) => { const v = editor.current?.getView(); if (v) setCodeStep(v, c); },
    savedCode: () => savedCode.current,
    onSaved: (c: string) => afterSave(c),
    isPlaying: () => fastPlayer.isPlaying(),
    swap: (c: string) => fastPlayer.swap(c, false),
    // compiled in the song runtime with no sound; only an error of the code itself counts against it (in Safari a
    // server that cannot be asked first refuses every run: that says nothing about the tap)
    check: (c: string) => editor.current!.evaluatePattern(c).then(() => null, (e) => (isCodeError(e) ? note(e) : null)),
    save: async (id: string, c: string, message: string) => { const v = await saveProject(id, c, message); if (projectRef.current === id) setOwnVersion(v); },
    onError: (m: string) => setNotice(m),
  };
  const tapsHostRef = useRef(tapsHost);
  tapsHostRef.current = tapsHost;
  const taps = useMemo(() => createTrackTaps({
    projectId: () => tapsHostRef.current.projectId(), getCode: () => tapsHostRef.current.getCode(), setCode: (c) => tapsHostRef.current.setCode(c),
    savedCode: () => tapsHostRef.current.savedCode(), onSaved: (c) => tapsHostRef.current.onSaved(c), isPlaying: () => tapsHostRef.current.isPlaying(),
    swap: (c) => tapsHostRef.current.swap(c), check: (c) => tapsHostRef.current.check(c), save: (id, c, m) => tapsHostRef.current.save(id, c, m), onError: (m) => tapsHostRef.current.onError(m),
  }), []);
  const tapsNow = useSyncExternalStore(taps.subscribe, taps.state);
  useEffect(() => { taps.codeChanged(); }, [code, taps]);
  useEffect(() => { taps.opened(); setOwnVersion(null); }, [projectId, taps]);
  const tapControls = useMemo(() => trackControls(code), [code]);
  const tapToolsAll = useMemo<TapTools>(() => ({
    controls: tapControls, undo: tapsNow.undo, solo: tapsNow.solo,
    onUndo: () => { taps.undo(); track('track-tap-undo'); },
    tap: (x, label) => { taps.tap(x, label); track('track-tap', { what: x.kind }); },
    setSolo: (p) => taps.solo(p),
    tried: (x) => applyTap(tapsHostRef.current.getCode(), x),
    hear: (c) => void taps.hear(c),
    started: () => taps.started(),
  }), [tapControls, tapsNow, taps]);
  /** Saves a version (with `message`, from /save); resolves to what happened, as the notice says it. */
  const save = async (message?: string): Promise<string> => {
    if (!projectId) return t('studio.app.openFirst');
    const current = editor.current?.getCode() ?? code;
    // checked before it becomes a version: code that doesn't run is only saved when you say so
    const problem = await checkProblem(current);
    if (problem && !window.confirm(t('studio.app.saveAnyway', { problem }))) { setNotice(t('studio.app.notSaved', { problem })); return t('studio.app.notSaved', { problem }); }
    try {
      const v = await saveProject(projectId, current, message);
      afterSave(current);
      setOwnVersion(v);
      setNotice(t('studio.app.savedVersion'));
      return message ? t('studio.app.savedVersionWith', { message }) : t('studio.app.savedVersionDone');
    } catch (e) { const m = e instanceof StaleVersionError ? appErrorText(e) : t('studio.app.saveFailed', { error: note(e) }); setNotice(m); return m; }
  };

  // one export at a time from this page (the server also caps concurrent uploads)
  const [exporting, setExporting] = useState(false);
  const exportBusy = useRef(false);
  /** A file's name without the folders it is in (the server's storage is not the person's business). */
  const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
  /** The parts pack's own upgrade dialog: the reason "the parts pack is part of Pro". */
  const partsProWall = () => { setUpgradeReason(t('studio.parts.wall')); setUpgradeOpen(true); };
  /** The game files' wall, and what their card asks the chat for (one request; `board`: the scenes' intent). */
  const gameWall = () => { track('game-paywall'); setUpgradeReason(t('studio.game.wall')); setUpgradeOpen(true); };
  const gameAsk = (text: string, board: boolean) => { setScreen(null); setAutoSend({ id: Date.now(), text, ...(projectId ? { projectId } : {}), ...(board ? { intent: 'board' as const } : {}) }); };
  /** "One theme, a whole game": a new track from the melody of this one (a scene of it) or of another, by rule. */
  const makeTheme = async (from: ThemeSource): Promise<{ ok: true } | { ok: false; error: string }> => {
    try {
      const here = editor.current?.getCode() ?? code;
      const source = 'project' in from ? { name: projects.find((p) => p.id === from.project)?.name ?? '', code: (await getProject(from.project)).code } : { name: trackName, code: here };
      const map = (await inspectCode(source.code)).map ?? null;
      const made = await makeThemeSet({ code: source.code, name: source.name, scenes: setScenes(here), map, ...('project' in from ? {} : { scene: from.scene }) });
      if (!made.ok) return { ok: false, error: 'no-tune' };
      const created = await createProject(starterName(t('studio.game.themeName', { name: source.name }), projects.map((p) => p.name)), made.code);
      flushDraft();
      await openProject(created.id, await listProjects());
      setScreen(null);
      setNotice(t('studio.game.themeMade', { name: created.name }));
      return { ok: true };
    } catch (e) { return { ok: false, error: note(e) }; }
  };
  const themeFrom = { sceneNames: scenes.map((s) => s.name), others: projects.filter((p) => p.id !== projectId).map((p) => ({ id: p.id, name: p.name })), make: makeTheme };
  /** Today's wall: the upgrade dialog with the reason "downloading is part of Pro". */
  const proWall = () => {
    setUpgradeReason(t('studio.app.proExportReason'));
    setUpgradeOpen(true);
  };
  /**
   * Song export on Free: say so and offer the ways to it (the video for TikTok and sharing stay free). One track's
   * download, when the server sells it ("Take this track with you"): the wall with the two offers, that payment
   * first. An album's download, or no such offer: the trial, as before.
   */
  const proExport = (album = false, why?: string) => {
    const m = why ?? t('studio.app.proExport', { upgrade: upgradeLabel });
    setNotice(m);
    exportOpts.current?.removeAttribute('open');
    if (downloadWall(downloadRule, projectId, album ? 'album' : 'track') !== 'pro') {
      // paid for in another tab meanwhile: the wall then shows "It is yours"
      refreshBilling();
      setTakeOpen('track');
    } else {
      track('wall-shown', { offers: 'pro' });
      proWall();
    }
    return m;
  };
  // the parts pack on Free: the one download wall, which says the pack is part of Pro beside "Take this track"
  const partsWall = () => {
    if (downloadWall(downloadRule, projectId, 'parts') === 'take-parts') { refreshBilling(); setTakeOpen('parts'); }
    else partsProWall();
  };
  /** Exports (the chosen range, or `opts` from /export); resolves to what happened, as the notice says it. */
  const runExport = async (opts: { range?: ExportRange; small?: boolean; onResult?(r: { mp3: string; wav?: string; freeMp3?: FreeMp3 }): void; /** The download wall opened instead. */ onWall?(): void } = {}): Promise<string> => {
    if (!projectId) return t('studio.app.openFirst');
    if (exportBusy.current) return t('studio.app.exportBusy');
    if (!canExportMp3(projectId)) { opts.onWall?.(); return proExport(); }
    exportBusy.current = true;
    setExporting(true);
    try {
      setNotice(t('studio.app.exporting'));
      const r = await exportSong(editor.current!, projectId, { small: opts.small ?? smallCopy, range: opts.range ?? toExportRange(rangeChoice), credit: creditLine });
      setExportsRev((n) => n + 1);
      opts.onResult?.(r);
      if (r.freeMp3) setFreeMp3Now(r.freeMp3);
      const small = r.small
        ? t('studio.app.exportedSmall', { file: fileName(r.small.path), kbps: r.small.kbps, mono: r.small.channels === 1 ? t('studio.app.exportedMono') : '',
          mb: formatNumber(r.small.bytes / 1e6, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), note: r.small.note ? t('studio.app.exportedNote', { note: r.small.note }) : '' })
        : '';
      const said = t('studio.app.exported', { range: r.range.whole ? '' : t('studio.app.exportedRange', { label: r.range.label }), files: r.wav ? t('studio.app.exportedBoth', { wav: fileName(r.wav), mp3: fileName(r.mp3) }) : fileName(r.mp3), small,
        peak: formatNumber(r.peakDb, { minimumFractionDigits: 1, maximumFractionDigits: 1 }), long: r.longRender ? t('studio.app.exportedLong') : '' });
      const all = r.freeMp3 ? `${said}. ${t('studio.app.freeMp3Left', { count: r.freeMp3.left, total: r.freeMp3.total })}` : said;
      setNotice(all);
      return all;
    } catch (e) {
      if (e instanceof ServerError && (e.code === 'pro_export' || e.code === 'free_mp3')) { opts.onWall?.(); return proExport(false, e.code === 'free_mp3' ? appErrorText(e) : undefined); }
      const m = t('studio.app.exportFailed', { error: note(e) }); setNotice(m); return m;
    }
    finally { exportBusy.current = false; setExporting(false); }
  };

  /** Download album (ZIP): each song's MP3 (fresh ones reused, the rest exported in turn), then one ZIP in the browser. */
  const [albumDownload, setAlbumDownload] = useState<{ groupId: string; text: string } | null>(null);
  const loadSamplesOf = async (id: string | null) => {
    const s = id ? await listSamples(id).catch(() => null) : null;
    await getRuntime().request({ type: 'loadSamples', url: s && s.folders.length ? s.mapUrl : '', ...(s ? { version: s.version } : {}) });
  };
  const downloadAlbum = async (groupId: string) => {
    if (exportBusy.current) { setNotice(t('studio.app.exportBusy')); return; }
    if (!canExport) { setProjectsOpen(null); proExport(true); return; }
    const album = groups.find((g) => g.id === groupId);
    const songs = projects.filter((p) => p.groupId === groupId);
    if (!album || !songs.length) return;
    exportBusy.current = true;
    setExporting(true);
    const say = (text: string) => { setAlbumDownload({ groupId, text }); setNotice(t('studio.app.albumProgress', { album: album.name, text })); };
    let otherSamples = false;
    try {
      const r = await exportAlbum(songs, {
        listExports,
        render: async (s) => {
          const { code: saved } = await getProject(s.id);
          // a song's own uploaded sounds, while it renders (the open song's come back after)
          await getRuntime().forSong(s.id);   // each track renders in a runtime document of its own
          if (s.id !== projectId) { otherSamples = true; await loadSamplesOf(s.id); }
          await exportSong(editor.current!, s.id, { code: saved });
        },
        fetchFile: async (id, file) => {
          const res = await fetch(exportFileUrl(id, file));
          if (!res.ok) throw new Error(t('studio.app.albumFetchFailed', { status: res.status }));
          return new Uint8Array(await res.arrayBuffer());
        },
        onProgress: (p) => say(p.stage === 'zip' ? t('studio.app.albumZip') : t(p.reused ? 'studio.app.albumAdding' : 'studio.app.albumExporting', { n: p.done + 1, total: p.total, name: p.name })),
      });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(r.blob);
      a.download = `${safeFileName(album.name, t('studio.app.albumFile'))}.zip`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      setExportsRev((n) => n + 1);
      setNotice(t('studio.app.albumDone', { file: a.download, tracks: t('studio.tracks', { count: songs.length }), reused: r.reused ? t('studio.app.albumReused', { count: r.reused }) : '' }));
    } catch (e) {
      if (e instanceof ServerError && e.code === 'pro_export') { setProjectsOpen(null); proExport(true); }
      else setNotice(t('studio.app.albumFailed', { error: note(e) }));
    } finally {
      getRuntime().forSong(projectId ?? '');
      if (otherSamples) await loadSamplesOf(projectId).catch(() => {});
      exportBusy.current = false;
      setExporting(false);
      setAlbumDownload(null);
    }
  };

  /** Video for TikTok (export/clip.ts): progress in the status line, then the Exports tab with the MP4. */
  const runClip = async () => {
    if (!projectId || exportBusy.current) return;
    exportBusy.current = true;
    setClipping(true);
    exportOpts.current?.removeAttribute('open');
    const words = { plan: t('studio.app.clipPlan'), sound: t('studio.app.clipSound'), picture: t('studio.app.clipPicture'), mp4: t('studio.app.clipMp4') } as const;
    try {
      const { file, plan } = await exportClip(editor.current!, projectId, {
        mark: clipMark,
        credit: creditLine,
        onProgress: (p) => setNotice(p.stage === 'sound' || p.stage === 'picture' ? t('studio.app.clipProgress', { stage: words[p.stage], percent: Math.round(p.done * 100) }) : t('studio.app.clipStage', { stage: words[p.stage] })),
      });
      setExportsRev((n) => n + 1);
      const seconds = Math.round(plan.toSec - plan.fromSec);
      const length = plan.section ? t('studio.app.clipLengthFrom', { seconds, section: plan.section }) : t('studio.app.clipLength', { seconds });
      if (phone) {
        // a phone has no Exports: the notice saves the video itself (the share sheet, else a download).
        // The file is fetched ahead, so the tap shares it at once (Safari wants the share inside the tap).
        const name = fileName(file);
        const entry = (await listExports(projectId).catch(() => [])).flatMap((x) => x.files).find((f) => f.kind === 'mp4' && fileName(f.file) === name);
        const url = exportFileUrl(projectId, entry?.file ?? file);
        const download = () => { const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); };
        const video = fetch(url, { credentials: 'same-origin' }).then(async (r) => new File([await r.blob()], name, { type: 'video/mp4' }));
        video.catch(() => {});
        const m = t('studio.app.videoReady', { length });
        setNoticeText(m);
        logNotice(m);
        toasts.show(m, 'notice', { label: t('studio.app.saveToPhotos'), run: () => {
          void video.then(async (f) => {
            if (!navigator.canShare?.({ files: [f] })) { download(); return; }
            await navigator.share({ files: [f] }).catch((e: Error) => { if (e.name !== 'AbortError') download(); });
          }, download);
        } });
      } else {
        showTab('exports');
        setNotice(t('studio.app.videoReadyFile', { file, length }));
      }
    } catch (e) { setNotice(t('studio.app.videoFailed', { error: note(e) })); }
    finally { exportBusy.current = false; setClipping(false); }
  };

  // "Music for my video" (video/MusicForVideo.tsx): the track fitted to a clip, on the device; its download follows the plan rules
  const musicForVideo = useMusicForVideo({ phone, projectId, trackName: projects.find((p) => p.id === projectId)?.name ?? t('studio.unsavedSketch'), inspected, editor, playing,
    // the fitted track is a track download: the same rule and the same two-offer wall; the video saved on the device is
    // never walled, and a paid plan or this track paid for once may turn its mark off
    canDownload: () => canExportTrack(projectId), onWall: () => { proExport(); },
    canHideMark: canHideVideoMark({ hosted: Boolean(hostedMe), plan, trial: Boolean(billing?.trial), tracksTaken }, projectId),
    maxVideoSec: videoMaxSeconds({ hosted: Boolean(hostedMe), plan, trial: Boolean(billing?.trial), tracksTaken }, projectId), busy: clipping || exporting,
    askChat: (text) => setAutoSend({ id: Date.now(), text, ...(projectId ? { projectId } : {}) }), soundLocked: () => soundLockedHint(), onError: reportError, returnTo: moreButton });

  /** An app command's action (/export, /save, /play, /tempo), done as the buttons do it; resolves to what happened. */
  const runAppAction = async (a: AppAction): Promise<string> => {
    const e = editor.current;
    // the sections of the code as it is now (an edit just before may not be checked yet)
    const section = async (words?: string) => {
      if (!words || !e) return null;
      const sections = (await inspectCode(e.getCode())).map?.sections ?? [];
      const s = findSection(sections, words);
      if (!s) throw new Error(sections.length ? t('studio.app.noSection', { words, list: sections.map((x) => x.label).join(', ') }) : t('studio.app.noSections'));
      return s;
    };
    switch (a.type) {
      case 'export': {
        const s = await section(a.section);
        return runExport({ range: s ? { kind: 'section', index: s.index } : { kind: 'all' }, ...(a.small ? { small: true } : {}) });
      }
      case 'save': return save(a.message);
      case 'play': {
        if (!e) return t('studio.app.openFirst');
        if (phone && getRuntime().soundNeedsTap()) return t('studio.phone.tapAgain');
        const s = await section(a.section);
        if (s) { await e.playFrom(s.startCycle); return t('studio.app.playingFrom', { label: s.label }); }
        await e.play();
        return t('studio.app.playing');
      }
      case 'tempo': {
        if (!e) return t('studio.app.openFirst');
        e.edit(setTempoBpm(e.getCode(), a.bpm), { focus: false });
        return t('studio.app.tempoSet', { bpm: a.bpm });
      }
    }
  };

  // ---- a phone's ⋯ list: Share a link, Download MP3, "Edit it on my laptop" ----
  type ShareStatus = { text: string; failed?: boolean } | null;
  /** Emails the account's own address a one-time sign-in link that opens this song on a laptop (auth/laptopLink.ts). */
  const sendToLaptop = async (from: 'share' | 'code'): Promise<ShareStatus> => {
    if (!projectId || !hostedMe) return null;
    track('send-laptop', { from });
    const r = await sendSongLink(projectId);
    if (!r.ok) return { text: r.error, failed: true };
    track('link-sent', { from });
    return { text: t('studio.app.linkSent', { email: r.email ?? hostedMe.user.email }) };
  };
  /**
   * Shares the track's page (shared now, or brought up to date, first): the phone's share sheet, else the address is
   * copied. No nickname first: an account with none gets a default name with the share (songs/shareNow.ts). Safari
   * wants the share inside the tap, so when the wait for the link took too long the toast offers Share again.
   */
  const shareLink = async (): Promise<void> => {
    const id = projectRef.current;   // (also from the first sign-in's toast, made before the track was open)
    if (!id) return;
    try {
      const { share, nickname } = await getShare(id);
      const live = Boolean(share?.shared && !share.takenDown);
      const fresh = share && live && share.upToDate && nickname ? share : (await shareNow(id, live && !share!.upToDate)).share;
      if (!live) countShare('more', typeof navigator.share === 'function' ? 'sheet' : 'copied');
      const url = songUrl(fresh.id);
      const copy = async () => { await navigator.clipboard.writeText(url); toasts.show(t('studio.app.copied', { url }), 'notice'); };
      const share_ = () => navigator.share({ url });
      if (!navigator.share) { await copy(); return; }
      await share_().catch(async (e: Error) => {
        if (e.name === 'AbortError') return;
        toasts.show(t('studio.app.linkReady'), 'notice', { label: t('studio.share'), run: () => { void share_().catch(() => copy().catch(() => {})); } });
      });
    } catch (e) { toasts.show(appErrorText(e), 'error'); }
  };
  /** Exports the song (Pro, or a track paid for once) and downloads its MP3, or its WAV. */
  const downloadMp3 = async (kind: 'mp3' | 'wav' = 'mp3'): Promise<ShareStatus> => {
    if (!projectId) return null;
    let made: string | null = null;
    let free: FreeMp3 | undefined;
    let walled = false;
    const said = await runExport({ onResult: (r) => { made = (kind === 'wav' ? r.wav : r.mp3) ?? null; free = r.freeMp3; }, onWall: () => { walled = true; } });
    if (made === null) return walled ? null : { text: said, failed: true };
    const name = fileName(made);
    const files = (await listExports(projectId).catch(() => [])).flatMap((e) => e.files);
    const file = files.find((f) => f.kind === kind && fileName(f.file) === name)?.file;
    if (!file) return { text: said };
    const a = document.createElement('a');
    a.href = exportFileUrl(projectId, file);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    const left = free as FreeMp3 | undefined;
    return { text: `${t('studio.app.downloaded', { name })}${left ? `. ${t('studio.app.freeMp3Left', { count: left.left, total: left.total })}` : ''}` };
  };
  const codeOnLaptop = () => void sendToLaptop('code').then((st) => { if (st) toasts.show(st.text, st.failed ? 'error' : 'notice'); });
  const askPage = (starting || asking) && (
    <AskFirst phone={phone} songKey={projectId ?? ''} onAsk={(w, intent, name, arabic) => askFor(w, intent, undefined, name, arabic)} onPick={startFrom} onHear={() => editor.current?.stop()} back={askBack} prefill={askPrefill} noChat={chatOff} playsOnPick={!(phone && isWebKitOnly(navigator.userAgent))}
      week={week ? { now: week, off: Boolean(hostedMe && chatLimit), outLine: weekOutLine(week, plan === 'free' ? billing?.freeReplies : null), onMake: () => makeWeekTrack('ask'), onOpen: openWeekTrack } : null}
      freeLine={hostedMe ? freeStartLine(billing) : null} onUpgrade={hostedMe ? () => setUpgradeOpen(true) : undefined} upgradeLabel={upgradeLabel}
      // over an open track: a laptop goes back with Cancel, and its ready tracks are the New track box; a phone goes back by My tracks
      onClose={starting ? undefined : () => { newChatGroup.current = null; setAskBack(null); setAsking(false); }}
      onReady={starting || phone ? undefined : () => { setAsking(false); setDialog({ kind: 'new', mode: 'template' }); }}
      onTracks={starting ? undefined : () => { newChatGroup.current = null; setAsking(false); setScreen('tracks'); }}
      onTrash={starting && trashCount ? () => setTrashOpen(true) : undefined} onSignOut={starting && hostedMe ? () => void doSignOut() : undefined} />
  );
  const trashDialog = trashOpen && (
    <TrashDialog onClose={() => setTrashOpen(false)} onNotice={setNotice}
      onRestored={(p) => {
        if (!starting) { void listProjects().then(setProjects).catch(() => {}); return; }
        setTrashOpen(false);
        void safely(async () => { await openProject(p.id, await listProjects()); setStarting(false); });
      }} />
  );
  const shareDialog = shareOpen && projectId && (
    <ShareDialog projectId={projectId} projectName={projects.find((p) => p.id === projectId)?.name ?? projectId} dirty={isDirty()} onClose={() => setShareOpen(false)} />
  );
  const upgradeDialog = upgradeOpen && <UpgradeDialog trialDays={trialDays} trialUsed={trialUsed} prices={billing?.prices ?? hostedMe?.billing.prices} reason={upgradeReason ?? undefined}
    studioPrices={(billing ?? hostedMe?.billing)?.planPrices?.studio} canStudio={Boolean((billing ?? hostedMe?.billing)?.canStudio)}
    local={readLocal((billing ?? hostedMe?.billing)?.local)} onPriceChanged={refreshBilling} onClose={() => { setUpgradeOpen(false); setUpgradeReason(null); }} />;
  // the download wall with the two offers; a track that is paid for (here, or meanwhile in another tab) shows "It is yours"
  const ownedOpen = takeOpen === 'track' && projectId && tracksTaken?.includes(projectId) ? { id: projectId, paid: null } : null;
  const yours = yoursFor ?? ownedOpen;
  const takeDialog = yours
    ? (
      <TrackYours name={projects.find((p) => p.id === yours.id)?.name ?? yours.id} paid={yours.paid}
        onClose={() => { setYoursFor(null); setTakeOpen(false); }}
        onDownload={(kind) => downloadMp3(kind)} />
    )
    : takeOpen && trackOffer && projectId && hostedMe && (
      <TakeTrackWall projectId={projectId} priceUsd={trackOffer.priceUsd} local={readLocal((billing ?? hostedMe.billing).local)} proPrices={billing?.prices ?? hostedMe.billing.prices}
        trialDays={trialDays} trialUsed={trialUsed} forParts={takeOpen === 'parts'} onClose={() => setTakeOpen(false)} onPriceChanged={refreshBilling}
        onOwned={() => { refreshBilling(); if (takeOpen === 'parts') { setTakeOpen(false); partsProWall(); } }}
        onPro={() => { const parts = takeOpen === 'parts'; setTakeOpen(false); if (parts) partsProWall(); else proWall(); }} />
    );
  if (initial === null) return askPage ? <>{askPage}{upgradeDialog}{trashDialog}</> : <div className="loading">{t('common.loading')}</div>;
  const current = projects.find((p) => p.id === projectId);
  const boardProps = { name: current?.name ?? t('studio.unsavedSketch'), code, projectId, hosted: Boolean(hostedMe), changeOff: hostedMe ? sceneChangeOff(chatLimit, billing) : null,
    onChangeScene: (sc: Parameters<typeof changeSceneDraft>[0]) => { setScreen(null); setChatDraft((d) => ({ text: changeSceneDraft(sc), id: (d?.id ?? 0) + 1 })); } };
  // a phone never shows the code: the track's sheet has the player
  const codeShown = showCode && !phone;
  const soundsTab = <SoundsTab projectId={projectId} code={code} onPick={(c) => setPickedSound((p) => ({ code: c, id: (p?.id ?? 0) + 1 }))} />;
  // A change that landed is the track now. The player draws it against the track as it was before (New / Changed on
  // its parts): `code` is that earlier version, `changeCode` the kept one, shown unless Before is playing.
  const beforeReport = landedChange && beforeInspect.inspected?.code === landedChange.beforeCode ? beforeInspect.report : null;
  const changeView = landedChange && beforeReport
    ? { code: landedChange.beforeCode, report: beforeReport, changeCode: code, changeReport: report, changeShown: landedChange.previewing !== 'original' }
    : { code, report };
  // "Pass the track": a friend's version of this track is on offer (friend/). It waits while a change of the maker's own is in review.
  // And it shows only while the friend's card is the one card that asks something (chat/asks.ts): not beside the
  // weekly limit card or a named test's ask.
  const friendOn = friendOffer(friendVersions, projectId) && !landedChange && chatAsking === 'friend';
  // the tap controls change the track as it is: not while Before is shown, nor over unsaved edits of last time that wait
  // for Restore or Discard, a friend's version, nor while a reply is being written into the editor
  const tapTools = landedChange?.previewing === 'original' || (draftOffer && draftOffer.projectId === projectId) || friendOn || writingNow() ? undefined : tapToolsAll;
  const friendCompare = (kind: { phone?: boolean; compact?: boolean; more?: React.ReactNode; playButton?(el: HTMLButtonElement | null): void }) => <FriendCompare projectId={projectId} name={current?.name ?? ''} code={code} {...kind} locked={phone ? () => soundLockedHint() : undefined} />;
  const codeTab = (
    <div className={`code-tab${codeShown ? '' : ' player-mode'}`}>
      {friendOn && !phone && friendCompare({ compact: codeShown })}
      {musicForVideo.card}
      {!codeShown && !phone && !friendOn && (
        <PlayerView name={current?.name ?? t('studio.unsavedSketch')} album={groups.find((g) => g.id === current?.groupId)?.name ?? null} playing={playing}
          change={landedChange && <ChangeStrip change={landedChange} />} {...changeView} place={playPlace} tools={tapTools}
          waiting={(projectId !== null && chatSettled !== projectId) || (!report && !inspectOffline) || (Boolean(landedChange) && !beforeReport && !beforeInspect.offline)}
          play={(c) => editor.current!.play(c)} stop={() => editor.current?.stop()} onError={reportError} />
      )}
      {draftOffer && draftOffer.projectId === projectId && (
        <div className="draft-banner" role="status">
          <span>{t('studio.app.draftOffer', { time: draftTime(draftOffer.draft.at) })}</span>
          <button className="btn btn-primary" onClick={() => { const d = draftOffer.draft; setDraftOffer(null); editor.current?.setCode(d.code); setNotice(t('studio.app.draftRestored')); }}>{t('studio.app.draftRestore')}</button>
          <button className="btn btn-outline" onClick={() => { setDraftOffer(null); flushDraft(); }}>{t('studio.app.draftDiscard')}</button>
        </div>
      )}
      {/* Code view: the same review bar, in the place of the editor's old top review bar */}
      {codeShown && landedChange && <ChangeStrip change={landedChange} />}
      <Editor ref={editor} initialCode={initial} onChange={(c) => { scratchDirty.current ||= c !== SCRATCH; setCode(c); if (!writingNow()) scheduleDraft(); }} issues={report?.issues}
        inspected={inspected} onError={reportError} onSelectionChange={setHasSelection} onPlayingChange={setPlaying} />
      <VisualsPanel />
      <StatusBar editor={editor} code={code} report={report} inspected={inspected} inspectOffline={inspectOffline}
        notice={shownTab === 'code' ? notice : ''} hasSelection={hasSelection} onRunSelection={runSelection} playing={playing} onError={reportError}
        splitSounds={soundsBelow} onToggleSplitSounds={toggleSplitSounds} />
      {soundsBelow && <>
        <RowSplitter share={soundsShare} onShare={setSoundsShare} />
        <div className="split-sounds" style={{ flexBasis: `${soundsShare * 100}%` }}>{soundsTab}</div>
      </>}
    </div>
  );
  /** From the console: show the code tab and put the cursor on the line (after the tab is visible). */
  const jumpToLine = (line: number, col?: number) => {
    showTab('code');
    requestAnimationFrame(() => editor.current?.goToLine(line, col));
  };
  // on a phone the sidebar is a drawer: whatever you pick in it closes it
  const fromDrawer = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => { setDrawerOpen(false); fn(...a); };
  // the chat's top bar, right side: whether the track is saved (Share is in the track panel's top bar on a laptop)
  const headTools = projectId && isDirty() && !writingNow()
    ? <button className="btn btn-outline" title={t('studio.app.saveTitle')} onClick={() => void save()}>{t('studio.save')}</button>
    : projectId ? <span className="saved-mark" role="status">{t('studio.saved')}</span> : null;
  // the laptop's track panel: Player first; Code and the tools (Sounds, Log, History, Downloads) are in More, each
  // shown in the same panel with a way back. Player and Code are the account's view (stored on the server)
  const toPlayer = () => { chooseView(false); choosePanel('code'); };
  const toCode = () => { chooseView(true); choosePanel('code'); };
  const exportGroup = (
    <div className="export-group">
      <button className="btn btn-outline" disabled={!projectId || exporting} aria-busy={exporting} title={t(canExportTrack(projectId) ? 'studio.app.exportTitle' : canExportMp3(projectId) ? 'studio.app.exportTitleMp3' : 'studio.app.exportTitlePro')} onClick={() => void runExport()}>
        <svg className="ic ic-3-5" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 2v7M4 6.5L7 9.5l3-3M2.5 12h9" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span className="tool-label">{t('studio.app.export')}</span>
      </button>
      <details ref={exportOpts} className="popover export-opts">
        <summary className="btn btn-outline btn-icon" aria-label={t('studio.app.exportOptions')} title={t('studio.app.exportOptions')}><svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg></summary>
        <div className="popover-panel">
          <ExportOptions map={report?.map ?? null} choice={rangeChoice} onChoice={setRangeChoice} small={smallCopy} onSmall={setSmallCopy} hosted={Boolean(hostedMe)}
            onVideo={() => void runClip()} videoBusy={clipping || exporting} videoMark={clipMark} onVideoMark={setClipMark} canHideMark={!hostedMe || (hostedMe.plan !== 'free' && !billing?.trial)}
            freeMp3={canExportTrack(projectId) ? null : freeMp3} onWav={() => { exportOpts.current?.removeAttribute('open'); proExport(false, t('studio.app.proExportReason')); }}
            credit={creditLine} onCredit={setCreditLine} canHideCredit={!hostedMe || hostedMe.plan !== 'free' || Boolean(projectId && tracksTaken?.includes(projectId))}
            {...(hostedMe && projectId ? { onGame: () => { exportOpts.current?.removeAttribute('open'); openGameSheet(projectId, trackName); } } : {})}
            onMusicForVideo={() => { exportOpts.current?.removeAttribute('open'); showTab('code'); musicForVideo.open(); }} />
        </div>
      </details>
    </div>
  );
  const accountMenu = (compact?: boolean) => hostedMe && <AccountMenu me={hostedMe} billing={billing} compact={compact} onUpgrade={fromDrawer(() => setUpgradeOpen(true))} onManageBilling={manageBilling} onSignOut={doSignOut} onAccount={fromDrawer(() => setAccountOpen(true))} onOpen={refreshBilling}
    onSettings={fromDrawer(() => setSettingsOpen(true))} onTrash={fromDrawer(() => setTrashOpen(true))} onTopUp={(pack) => void topUp(pack, '')}
    onDevelopment={() => window.location.assign('/development')} />;
  const sidebar = (
    <Sidebar projects={projects} projectId={projectId} disabled={offline} onOpen={fromDrawer((id: string) => { setProjectsOpen(null); void switchProject(id); })} onNew={fromDrawer(() => { setProjectsOpen(null); newChatGroup.current = null; newProject(); })} onRename={fromDrawer(renameProjectById)}
      onDuplicate={duplicate} onDelete={fromDrawer((id: string) => setDialog({ kind: 'delete', id }))} onReveal={hostedMe ? undefined : reveal} onImport={fromDrawer(() => newProject('import'))}
      onSettings={fromDrawer(() => setSettingsOpen(true))} learnHref={hostedMe ? '/learn' : undefined} onCollapse={overlaySidebar ? () => setDrawerOpen(false) : () => setSidebar(false)} collapseLabel={overlaySidebar ? t('studio.app.closeTracks') : undefined} closed={!overlaySidebar && !sidebarOpen}
      onTrash={fromDrawer(() => setTrashOpen(true))}
      onNewIn={fromDrawer((gid: string) => { newChatGroup.current = gid; newProject(); })}
      groups={groups} onAlbums={fromDrawer((id?: string) => setProjectsOpen({ id: id ?? null }))} onColor={(gid, color) => { updateGroup(gid, { color }).then(setGroups).catch(reportError); }} onMove={moveSong} onMoveTo={fromDrawer(setMoveFor)} onPin={pinTrack}
      accountElsewhere={Boolean(hostedMe)} usage={usage && <UsageCard usage={usage} onUpgrade={fromDrawer(() => setUpgradeOpen(true))} />} />
  );
  // ---- the laptop's track panel: the track (Player, or Code), or a tool from More, with a way back ----
  const laptopTabs = [
    ...(scenes.length > 0 ? [{ id: 'board', label: t('studio.board.tab'), hint: t('studio.panels.boardHint'), content: <BoardPane {...boardProps} change={landedChange && <ChangeStrip change={landedChange} />} /> }] : []),
    { id: 'code', label: t('studio.app.tabTrack'), content: codeTab },
    ...(soundsBelow ? [] : [{ id: 'sounds', label: t('studio.app.tabSounds'), hint: t('studio.panels.soundsHint'), content: soundsTab }]),
    { id: 'console', label: t('studio.app.tabConsole'), hint: t('studio.panels.logHint'), badge: <ConsoleBadge />, content: <ConsoleTab visible={shownTab === 'console'} onJump={jumpToLine} /> },
    { id: 'history', label: t('studio.app.tabHistory'), hint: t('studio.panels.historyHint'), content: (
      <HistoryTab projectId={projectId} refreshKey={historyRev} isDirty={isDirty}
        onPlay={(c) => editor.current!.play(c)} onStop={() => editor.current?.stop()} onFork={(c, v) => void forkVersion(c, v)} onRestore={(c, v) => {
        editor.current?.setCode(c);
        showTab('code');
        setNotice(t('studio.app.restoredVersion', { label: versionLabel(v) }));
      }} />
    ) },
    { id: 'exports', label: t('studio.app.tabExports'), hint: t('studio.panels.downloadsHint'), content: (
      <ExportsTab projectId={projectId} refreshKey={exportsRev} onNotice={setNotice} onPartsWall={partsWall} onGameWall={gameWall} onGameAsk={gameAsk} theme={themeFrom} scenes={scenes.length > 0} exporting={exporting} onExport={() => void runExport()}
        retentionDays={plan === 'free' ? hostedMe?.limits.exportRetentionDays : null} hosted={Boolean(hostedMe)} phone={phone} />
    ) },
  ] as WorkTab[];
  // a panel kept from an earlier visit that this track does not have now: the track
  const shownPanel = laptopTabs.some((x) => x.id === tab) ? tab : 'code';
  const toolOrder = ['sounds', 'history', 'exports', 'console'];
  const moreItems: PanelItem[] = [
    // a board's track: its Board first, and the Player (the board is that track's main view, so the Player is a way there)
    ...(scenes.length > 0 ? [{ id: 'board', label: t('studio.board.tab'), hint: t('studio.panels.boardHint') }, { id: PLAYER_ITEM, label: t('studio.app.player'), hint: t('studio.panels.playerHint') }] : []),
    { id: CODE_ITEM, label: t('studio.app.code'), hint: t('studio.panels.codeHint') },
    ...(soundsBelow ? [{ id: 'sounds', label: t('studio.app.tabSounds'), hint: t('studio.panels.soundsHint') }] : []),
    ...laptopTabs.filter((x) => x.id !== 'code' && x.id !== 'board').sort((a, b) => toolOrder.indexOf(a.id) - toolOrder.indexOf(b.id)),
  ];
  const pickMore = (id: string) => {
    if (id === PLAYER_ITEM) { toPlayer(); return; }
    if (id === 'board') { setTab('board'); return; }   // the board's own place, not kept as the person's panel
    if (id === CODE_ITEM || (id === 'sounds' && soundsBelow)) toCode();   // (Sounds under the code: the Code view has them)
    else choosePanel(id);
  };
  const toBoard = () => setTab('board');
  const panelLead = phone ? undefined
    : shownPanel === 'board' ? undefined
    // a board's track: the Player and the tools go back to the Board ("‹ Board"); the Code goes back to the Player
    : scenes.length > 0 && shownPanel === 'code' && !codeShown ? <PanelBack back={t('studio.board.tab')} title={t('studio.app.player')} onBack={toBoard} />
    : scenes.length > 0 && shownPanel !== 'code' ? <PanelBack back={t('studio.board.tab')} title={laptopTabs.find((x) => x.id === shownPanel)!.label} onBack={toBoard} />
    : shownPanel !== 'code'
      ? <PanelBack back={codeShown ? t('studio.app.code') : t('studio.app.player')} title={laptopTabs.find((x) => x.id === shownPanel)!.label} onBack={() => choosePanel('code')} />
      : codeShown ? <PanelBack back={t('studio.app.player')} title={t('studio.app.code')} onBack={toPlayer} /> : undefined;
  const tools = phone ? undefined : (
    <>
      <VolumeControl />
      {hostedMe && <button className="btn btn-primary" disabled={!projectId} title={t('studio.app.shareTitle')} onClick={() => setShareOpen(true)}>{t('studio.share')}</button>}
      {exportGroup}
      <MoreMenu items={moreItems} current={shownPanel !== 'code' ? shownPanel : codeShown ? CODE_ITEM : scenes.length > 0 ? PLAYER_ITEM : null} onPick={pickMore} badge={<ConsoleBadge />} />
      {accountMenu(true)}
    </>
  );
  // ---- a phone's screens over the chat (mock v3) ----
  const trackName = current?.name ?? t('studio.unsavedSketch');
  const closeScreen = () => setScreen(null);
  /**
   * An iPhone before its first tap reaches the song runtime: a tap that came through the frame over a Play has set
   * this free already, so a click that finds it locked landed beside the frame (it lies over the waiting change's card,
   * or the runtime was not ready yet). Playing then would only bring up the grey "Tap to turn on sound": it says what
   * to tap instead. The other ways to play on a phone check this too (the card, the sheet's seek line, /play, a track
   * opened to play).
   */
  const soundLockedHint = () => {
    if (!getRuntime().soundNeedsTap()) return false;
    toasts.show(t(landedChange ? 'studio.change.tapToHearHint' : 'studio.phone.tapAgain'), 'notice');
    return true;
  };
  const phonePlay = () => {
    if (soundLockedHint()) return;
    if (landedChange) { resumeNext.current = true; landedChange.after(); return; }
    const place = pausedAt ?? undefined;
    setPausedAt(null);
    setPlayingFrom(pausedAt);
    playPlace[1]({ from: pausedAt ?? 0, base: 0 });
    shift.current = 0;
    // a pause during a reply's wait: what was sounding plays on (the starter, or the parts so far), not the track's code
    const sounding = fastSounding.current?.() ?? undefined;
    void safely(() => editor.current!.resume(sounding, place));
  };
  /** Pause: silence, keeping the place (the play bar, the review bar and the track's sheet); Play plays on from it. */
  const phonePause = (place?: number) => void safely(async () => {
    const at = await editor.current!.pause();
    setPausedAt(place ?? at + shift.current);
    setPlayingFrom(null);
  });
  const moreActions: MenuAction[] = [
    ...(hostedMe ? [{ label: t('studio.phone.shareLink'), icon: <ShareIcon />, run: () => void shareLink(), disabled: !projectId }] : []),
    { label: t('studio.phone.download'), icon: <DownloadIcon />, run: () => void downloadMp3().then((st) => { if (st) toasts.show(st.text, st.failed ? 'error' : 'notice'); }), disabled: !projectId || exporting, ...(canExportMp3(projectId) ? {} : { note: 'Pro' }) },
    // Free's download is the MP3; the WAV and the wider use are one tap away (the two-offer wall)
    ...(projectId && freeMp3 && !canExportTrack(projectId) ? [{ label: t('account.yours.wav'), icon: <DownloadIcon />, run: () => { proExport(false, t('studio.app.proExportReason')); }, note: 'Pro' }] : []),
    ...(hostedMe ? [partsAction({ projectId, name: trackName, free: plan === 'free' && !(projectId && (billing ?? hostedMe?.billing)?.partsOpen?.includes(projectId)), onWall: partsWall }), gameAction({ projectId, name: trackName, free: plan === 'free' && !(projectId && (billing ?? hostedMe?.billing)?.partsOpen?.includes(projectId)) && !(projectId && tracksTaken?.includes(projectId)) })] : []),
    { label: t('studio.phone.video'), icon: <VideoIcon />, run: () => void runClip(), disabled: !projectId || clipping || exporting },
    { label: t('video.entry'), icon: <VideoIcon />, run: musicForVideo.open, disabled: !projectId },
    { label: t('studio.phone.seeCode'), icon: <CodeIcon />, run: () => setScreen('code'), disabled: !projectId },
    { label: t('studio.phone.rename'), icon: <PencilIcon />, run: () => { if (projectId) renameProjectById(projectId); }, disabled: !projectId },
    { label: t('studio.phone.delete'), icon: <TrashIcon />, run: () => { if (projectId) setDialog({ kind: 'delete', id: projectId }); }, danger: true, disabled: !projectId },
  ];
  const moreButtonEl = (ref?: typeof moreButton, className = 'phone-round') => <button ref={ref} type="button" className={className} aria-label={t('studio.phone.more')} aria-haspopup="dialog" onClick={() => setScreen('more')}><MoreIcon /></button>;
  /** The sheet's and the play bar's player: one place, one pause, the same first tap for sound. */
  const phonePlayer = {
    name: trackName, ...changeView, playing, version, pausedAt, playingFrom, pause: phonePause, place: playPlace,
    soundLocked: (say?: boolean) => (say ? soundLockedHint() : getRuntime().soundNeedsTap()), onShift: (n: number) => { shift.current = n; },
    play: (c: string) => { setPausedAt(null); setPlayingFrom(null); return editor.current!.play(c); }, stop: () => editor.current?.stop(), onError: reportError, tools: tapTools,
  };
  // the welcome-back block's card plays the open track: as the play bar does on a phone (it pauses), as the player's
  // round Play does on a computer (it stops)
  const welcome: WelcomeView | null = welcomeFor !== null && welcomeFor === projectId && current ? {
    updatedAt: current.updatedAt, playing, pauses: phone,
    onPlay: phone ? phonePlay : () => void safely(() => editor.current!.play()),
    onPause: phone ? () => phonePause() : () => editor.current?.stop(),
    ...(phone ? { playButton: primeOver } : {}),
    onNewTrack: () => { newChatGroup.current = null; newProject(); },
    onEnd: () => setWelcomeFor(null),
  } : null;
  const phoneScreens = phone && <>
    {screen === 'track' && (
      <PhoneSheet label={trackName} onClose={closeScreen} returnTo={tracksButton} end={moreButtonEl()} className="phone-track">
        <PlayerView list {...phonePlayer} playButton={primeOverPlayer} />
      </PhoneSheet>
    )}
    {screen === 'code' && (
      <PhoneSheet label={t('studio.phone.codeTitle', { name: trackName })} onClose={closeScreen} returnTo={moreButton} className="phone-code"
        foot={hostedMe && <div className="phone-code-foot"><button type="button" className="btn btn-outline" onClick={codeOnLaptop}><LaptopIcon />{t('studio.phone.editOnLaptop')}</button></div>}>
        <h1 className="phone-sheet-title">{trackName}</h1>
        <p className="phone-code-note">{t('studio.phone.codeNote')}</p>
        <pre className="phone-code-text" aria-label={t('studio.phone.codeLabel')}>{narrowCode(code)}</pre>
      </PhoneSheet>
    )}
    {screen === 'tracks' && (
      <PhoneTracks projects={projects} currentId={projectId} returnTo={tracksButton} onClose={closeScreen}
        onOpen={(id) => { setScreen(null); void switchProject(id); }} onNew={() => { newChatGroup.current = null; setScreen(null); setAsking(true); }}
        foot={hostedMe
          ? <AccountMenu me={hostedMe} billing={billing} onUpgrade={() => { setScreen(null); setUpgradeOpen(true); }} onManageBilling={manageBilling} onSignOut={doSignOut} onAccount={() => { setScreen(null); setAccountOpen(true); }} onOpen={refreshBilling}
              onSettings={() => { setScreen(null); setSettingsOpen(true); }} onTrash={() => { setScreen(null); setTrashOpen(true); }} onTopUp={(pack) => void topUp(pack, '')} learnHref="/learn" />
          : <button type="button" className="phone-track-row" onClick={() => { setScreen(null); setSettingsOpen(true); }}><strong>{t('account.menu.settings')}</strong></button>} />
    )}
    {screen === 'more' && <ActionSheet title={trackName} actions={moreActions} onClose={closeScreen} returnTo={moreButton} />}
    <PartsSheetHost onWall={partsWall} />
    {musicForVideo.sheet}
    {screen === 'board' && scenes.length > 0 && <BoardScreen {...boardProps} onClose={closeScreen} returnTo={boardButton} />}
  </>;
  return (
    <div className={`app${projectsOpen ? ' albums-open' : ''}${overlaySidebar ? ' no-sidebar' : sidebarOpen ? '' : ' sidebar-shut'}${phone ? ` phone${keyboard ? ' keyboard' : ''}` : ` panels${!codeShown && shownPanel === 'code' ? ' player-view' : ''}`}`} style={{ ['--work-w' as string]: `${workWidth}px` }}>
      {phone && <PhoneBar tracksButton={tracksButton} onTracks={() => setScreen('tracks')} />}
      {/* notices about the account span the whole app, above every column */}
      <div className="app-banners">
        {hostedMe && <BillingBanner billing={billing} onManageBilling={manageBilling} />}
        {hostedMe && <LegalBanner changed={hostedMe.legalUpdated ?? []} />}
      </div>
      {phone ? null : overlaySidebar
        ? drawerOpen && <Drawer label={t('studio.app.tracks')} returnTo={chatSongsButton} onClose={() => setDrawerOpen(false)}>{sidebar}</Drawer>
        : sidebar}
      <main className="center" inert={Boolean(projectsOpen)}>
        <ChatPanel
          projectId={projectId}
          copyOf={copyOf && copyOf.id === projectId ? copyOf.name : null}
          title={current?.name ?? t('studio.unsavedSketch')}
          titleMenu={current ? (close) => (
            <TrackMenuItems track={current} groups={groups} close={close} onOpen={switchProject} onNew={() => newProject()} onRename={renameProjectById}
              onDuplicate={duplicate} onDelete={(id) => setDialog({ kind: 'delete', id })} onReveal={hostedMe ? undefined : reveal} onPin={pinTrack} onMove={moveSong} onMoveTo={setMoveFor} />
          ) : undefined}
          leading={!phone && (narrow || !sidebarOpen)
            ? <button ref={chatSongsButton} className="btn btn-ghost chat-songs" aria-label={t('studio.app.showTracks')} aria-haspopup={narrow ? 'dialog' : undefined}
                title={t('studio.app.tracksTitle')} onClick={() => (narrow ? setDrawerOpen(true) : setSidebar(true))}><MenuIcon />{t('studio.app.tracks')}{usage && <UsageRing usage={usage} />}</button>
            : undefined}
          playing={playing}
          offline={offline}
          onOffline={() => setOffline(true)}
          onOnline={() => setOffline(false)}
          currentCode={code}
          getCode={() => editor.current!.getCode()}
          commands={commands}
          onAppAction={runAppAction}
          getSelection={() => editor.current?.getSelection() ?? { from: 0, to: 0 }}
          applyCode={(c) => editor.current!.setCode(c)}
          onSaved={afterSave}
          getSavedCode={() => savedCode.current}
          holdLanding={Boolean(draftOffer && draftOffer.projectId === projectId)}
          analyse={(c, from, to) => analyseRange(editor.current!, c, from, to)}
          play={(c) => {
            const place = pausedAt ?? undefined;
            setPausedAt(null); setPlayingFrom(null);
            shift.current = 0;
            // the review bar's Play on a paused track with a change just landed: it plays on from the same place
            if (resumeNext.current) { resumeNext.current = false; setPlayingFrom(place ?? null); playPlace[1]({ from: place ?? 0, base: 0 }); return editor.current!.resume(c, place); }
            playPlace[1]({ from: 0, base: 0 });   // the chat's own play is the track from its start, on the runtime's clock
            return editor.current!.play(c);
          }}
          stopPlayback={() => editor.current?.stop()}
          getEditorView={() => editor.current?.getView() ?? null}
          onShowCode={() => showTab('code')}
          headTools={!phone ? headTools : undefined}
          editsInEditor={!phone && codeShown}
          project={(() => { const g = current?.groupId ? groups.find((x) => x.id === current.groupId) : null; return g ? { name: g.name, onOpen: () => setProjectsOpen({ id: g.id }) } : null; })()}
          noEditor={!codeShown}
          onLandedChange={setLandedChange}
          onAsk={setChatAsking}
          onSettled={setChatSettled}
          onVersion={setVersion}
          ownVersion={ownVersion}
          welcome={welcome}
          previewOffer={previewOffer && previewOffer.projectId === projectId ? previewOffer.id : null}
          {...(phone ? {
            phone: { name: trackName, onOpenTrack: () => setScreen('track'), strip: setPartsStrip, review: Boolean(landedChange) || friendOn },
            // thumb first: the play bar on the message box; a change that landed puts the one review bar in its place, with Play
            // still at its start (the welcome-back block's card has the track's Play: no play bar under it, one Play for one
            // track)
            dock: welcome ? undefined : <><BoardDock scenes={scenes} onOpen={() => setScreen('board')} buttonRef={boardButton} /><PlayerView {...phonePlayer} playButton={primeOver} thumb={{
              strip: partsStrip, onOpenTrack: () => setScreen('track'), onPlay: phonePlay, more: landedChange ? undefined : moreButtonEl(moreButton, 'play-bar-more'),
              review: friendOn ? friendCompare({ phone: true, more: moreButtonEl(moreButton, 'play-bar-more'), playButton: primeOver }) : landedChange && <ChangeStrip phone change={landedChange} listenButton={primeOverChange} locked={() => soundLockedHint()}
                head={{ playing, onPlay: phonePlay, onPause: () => phonePause(), playButton: primeOver, more: moreButtonEl(moreButton, 'play-bar-more') }} />,
            }} /></>,
          } : {})}
          report={report}
          needsKey={settings !== null && !chatReady(settings)}
          onOpenSettings={() => setSettingsOpen(true)}
          onKeyMissing={() => void loadSettings()}
          pickedSound={pickedSound}
          draft={chatDraft}
          autoSend={autoSend}
          week={welcome && week ? {
            now: week, onOpen: openWeekTrack,
            // the plan's project limit: the way to more, as on the question screen; anything else is said as an error
            onMake: (place) => void makeWeekTrack(place).catch((e) => { if (hostedMe && e instanceof ServerError && e.code === 'project_limit') { setUpgradeReason(appErrorText(e)); setUpgradeOpen(true); } else reportError(e); }),
          } : null}
          weekNote={week?.made && week.made.id === projectId ? nextIdeaLine(week) : null}
          fast={fastPlayer}
          onAutoSendNothing={(sent, why) => void askMadeNothing(sent, why)}
          {...(hostedMe ? {
            hosted: { thinkDeeper: plan !== 'free' && !billing?.trial, deepByDefault: Boolean(hostedMe?.limits.thinkDeeperByDefault) && plan === 'studio', trialDays, freeReplies: plan === 'free' ? billing?.freeReplies : undefined,
              limit: chatLimit, plan: `${plan}${billing?.trial ? '-trial' : ''}`, upgradeLabel, trialUsed, canTopUp: billing?.canTopUp },
            onTopUp: (pack: TopUpPack, pending: string) => void topUp(pack, pending),
            onUpgrade: () => setUpgradeOpen(true), onTurnEnd: refreshBilling,
            // a named test's end: the one card over the chat box, on the end day and 3 days after ("Later" puts it off for this
            // visit only: it is back at the next one, until the ask's days end)
            ask: testCopy && !testLater ? <TestAsk copy={testCopy} onPriceChanged={refreshBilling} onAnswered={refreshBilling} onLater={() => setTestLater(true)} /> : undefined,
            // the weekly limit card's first way on: a phone shares the link at once, a computer opens the Share box
            onShare: () => { if (phone) void shareLink(); else setShareOpen(true); },
          } : {})}
        />
      </main>
      <Splitter inert={Boolean(projectsOpen)} width={workWidth} min={460} max={Math.max(480, window.innerWidth - 640)} onWidth={setWorkWidth} />
      {/* a phone keeps the editor mounted (it plays the track) but never shows this column */}
      <WorkPanel inert={Boolean(projectsOpen)} active={phone ? 'code' : shownPanel} onActive={setTab} tools={tools} lead={panelLead} strip={[]} tabs={phone ? [
        { id: 'code', label: t('studio.app.tabTrack'), content: codeTab },
      ] : laptopTabs} />
      {dialog?.kind === 'new' && <NewProjectDialog initialMode={dialog.mode} onCreate={doCreate} onClose={() => { newChatGroup.current = null; setDialog(null); }} />}
      {dialog?.kind === 'rename' && (
        <RenameDialog current={projects.find((p) => p.id === dialog.id)?.name ?? dialog.id} onRename={(n) => doRename(dialog.id, n)} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog title={t('studio.app.deleteTitle')} confirmLabel={t('studio.app.deleteTitle')} danger onClose={() => setDialog(null)} onConfirm={() => doDelete(dialog.id)}>
          <p>{rich('studio.app.deleteAsk', { name: projects.find((p) => p.id === dialog.id)?.name ?? dialog.id, b: (c) => <strong>{c}</strong> })}</p>
          {hostedMe && <p className="muted">{trashNote()}</p>}
          {dialog.id === projectId && isDirty() && <p className="warn">{t('studio.app.deleteUnsaved')}</p>}
        </ConfirmDialog>
      )}
      {(shownTab !== 'code' || phone) && <ToastArea onOpenConsole={() => showTab('console')} />}
      {settingsOpen && <SettingsDialog settings={settings} onChange={setSettings} onClose={() => setSettingsOpen(false)}
        hostedPanel={hostedMe ? (
          <section className="modal-section settings-plan">
            <div className="plan-head">
              <h3>{plan === 'free' ? t('studio.app.planFree') : plan === 'studio' ? t('studio.app.planStudio') : billing?.trial ? t('studio.app.planTrial') : billing?.comp ? t('studio.app.planComp') : t('studio.app.planPro')}</h3>
              {plan === 'free'
                ? <button className="btn btn-primary" onClick={() => { setSettingsOpen(false); setUpgradeOpen(true); }}>{upgradeLabel}</button>
                : billing?.hasBillingAccount === false ? null
                : <button className="btn btn-outline" onClick={() => void manageBilling().catch((e) => setNotice(appErrorText(e)))}>{t('studio.app.manageBilling')}</button>}
            </div>
            {plan === 'free'
              ? <p className="muted">{freeRepliesLine(billing) ? `${freeRepliesLine(billing)} ` : ''}{t('studio.app.proAdds')}{trialUsed ? '' : t('studio.app.freeFor', { count: trialDays })}</p>
              : <>
                {billing && <AllowanceMeter status={billing} />}
                {billing && billingLine(billing) && <p className="muted">{billingLine(billing)!.text}</p>}
                {billing && testBanner(billing) && <p className="muted">{testBanner(billing)!.text}</p>}
              </>}
            {topUpLeftLine(billing) && <p className="muted">{topUpLeftLine(billing)}</p>}
            {billing?.canTopUp && (
              <div className="topup-packs" aria-label={t('studio.app.topUp')}>
                {TOP_UPS.map((p) => <button key={p.pack} className="btn btn-outline topup-pack" onClick={() => void topUp(p.pack, '')}><strong>{shownPrice(`topup-${p.pack}`, p.price, localForAll(readLocal(billing?.local), TOP_UP_ITEMS)).text}</strong><span>{t('studio.app.topUpChanges', { count: p.changes })}</span></button>)}
              </div>
            )}
          </section>
        ) : undefined} />}
      {askPage}
      {askView && !starting && !asking && !asked && !phone && <ViewChoice onChoose={chooseView} />}
      {projectsOpen && (
        <ProjectsDialog songs={projects} initialId={projectsOpen.id} backTo={current?.name ?? null} onGroups={setGroups}
          onDownloadAlbum={(gid) => void downloadAlbum(gid)} downloading={albumDownload} downloadNote={canExport ? undefined : 'Pro'} play={(c) => void editor.current?.play(c).catch(reportError)} stop={() => editor.current?.stop()}
          onOpenSong={(id) => { refreshGroups(); void switchProject(id); }}
          onNewChat={(gid) => { newChatGroup.current = gid; newProject(); }}
          onClose={() => { editor.current?.stop(); setProjectsOpen(null); refreshGroups(); }} />
      )}
      {moveFor && (
        <MoveDialog trackName={projects.find((p) => p.id === moveFor)?.name ?? moveFor} groups={groups} currentId={projects.find((p) => p.id === moveFor)?.groupId ?? null}
          onClose={() => setMoveFor(null)}
          onMove={(gid) => { const id = moveFor; setMoveFor(null); void moveSong(id, gid); }}
          onCreate={async (name) => {
            const g = await createGroup({ name });   // a failure (a name taken) shows in the dialog
            const id = moveFor;
            setMoveFor(null);
            await moveSong(id, g.id, g.name);
          }} />
      )}
      {upgradeDialog}
      {takeDialog}
      {shareDialog}
      {accountOpen && hostedMe && <AccountDialog email={hostedMe.user.email} subscribed={willCharge(billing)} onClose={() => setAccountOpen(false)} onManageBilling={manageBilling} />}
      {trashDialog}
      {phoneScreens}
      {hostedMe && <GameSheetHost onWall={gameWall} onAsk={gameAsk} theme={themeFrom} scenes={scenes.length > 0} />}
    </div>
  );
}
