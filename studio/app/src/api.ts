import { LANG_HEADER, MAIL_CONSENT_VERSION } from '@shawarma/shared';
import { lang, t } from './i18n';
import type { WeekNow } from './chat/weekIdea';
import type { AnalysisReport, AppAction, ArabicPicks, ChatCard, ChatEvent, Decision, Feel, SlashCommand, InspectReport, ProjectSummary, Proposal, SongGroup, Range, Taps, VersionMeta } from '@shawarma/shared';

export class OfflineError extends Error {
  constructor(message = 'offline') { super(message); this.name = 'OfflineError'; }
}

/** fetch that maps network failures to OfflineError. */
const doFetch = async (url: string, init?: RequestInit): Promise<Response> => {
  // the page's language goes with every call (server errors, emails and the assistant answer in it)
  const headers = new Headers(init?.headers);
  if (!headers.has(LANG_HEADER)) headers.set(LANG_HEADER, lang());
  try { return await fetch(url, { ...init, headers }); } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw e;
    throw new OfflineError();
  }
};

/** An error from the server with its machine-readable `code` (hosted: allowance, project_limit, ...). */
export class ServerError extends Error {
  /** `song`: the song whose reply is still running (code other_song_busy). */
  song?: string;
  constructor(message: string, readonly status: number, readonly code?: string, readonly canUpgrade = false) { super(message); this.name = 'ServerError'; }
}

/** Fired on window when the session ended (a 401 from the API in hosted mode); Root shows the landing page. */
export const SIGNED_OUT_EVENT = 'shawarma:signed-out';

/** Turns a non-OK response into OfflineError (empty 5xx gateway-style) or Error carrying the server's {error} text. */
export async function failure(res: Response): Promise<Error> {
  const text = await res.text().catch(() => '');
  let msg = '';
  let code: string | undefined;
  let canUpgrade = false;
  let song: string | undefined;
  try {
    const o = JSON.parse(text);
    if (o && typeof o.song === 'string') song = o.song;
    if (o && typeof o.error === 'string') msg = o.error;
    if (o && typeof o.code === 'string') code = o.code;
    canUpgrade = Boolean(o?.canUpgrade);
  } catch { /* not JSON */ }
  if (!msg && [500, 502, 503, 504].includes(res.status) && !text.trim()) return new OfflineError();
  if (res.status === 401 && code === 'signed_out' && typeof window !== 'undefined') window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  const e = new ServerError(msg || text.trim() || t('account.error.requestFailed', { status: String(res.status) }), res.status, code, canUpgrade);
  if (song) e.song = song;
  return e;
}

/** Plan and allowance (mirrors server/src/billing/routes.ts BillingStatus). */
export interface MeBilling {
  plan: 'free' | 'pro' | 'studio'; status: string; ok: boolean; usedPercent: number; resetsAt: string;
  trial: boolean; trialEndsAt: string | null; trialDays: number; canUpgrade: boolean;
  code?: 'pro_required' | 'allowance' | 'global_cap' | 'trial_cap' | 'taste_cap'; message?: string; cancelAtPeriodEnd: boolean; periodEnd: string | null;
  /** On Free: this week's free changes, how many are left, and when the next ones come (account/billingApi.ts). */
  freeReplies?: { total: number; left: number; renewsAt?: string };
  /** Older servers leave these out. */
  interval?: 'month' | 'year' | null; paymentIssue?: 'past_due' | null; paymentGraceEndsAt?: string | null; prices?: { month: number; year: number; currency: string };
  /** A daily cap pausing chat for now; Pro's trial was had before (see BillingStatus). */
  paused?: { code: 'global_cap' | 'trial_cap' | 'taste_cap'; message: string; canUpgrade: boolean }; trialUsed?: boolean;
  /** Each paid plan's prices, and whether Studio can be bought with a checkout now (see BillingStatus). */
  planPrices?: Record<'pro' | 'studio', { month: number; year: number; currency: string }>; canStudio?: boolean;
  /** Riyal prices for a visitor in Saudi Arabia, and a subscription whose next charge is not known here (see BillingStatus). */
  local?: { currency: 'SAR'; vatIncluded: true; amounts: Partial<Record<string, number>> }; chargeUnknown?: boolean;
  /** What the subscription's next period costs, in its own currency (see BillingStatus). */
  charge?: { currency: string; amount: number };
  /** One track's download can be paid for once, and the tracks of this account that are (see BillingStatus). */
  trackOffer?: { priceUsd: number }; tracksTaken?: string[]; partsOpen?: string[];
}
/** Free's MP3 downloads of this month (the server's count; null where they are not counted). */
export interface FreeMp3 { total: number; left: number; renewsAt: string }
/** GET /api/me: who is signed in; hosted mode adds the plan and allowance. */
export type Me =
  | { mode: 'local'; user: { id: string; email: string; name: string | null; avatarUrl: string | null }; showCode?: boolean }
  | {
    mode: 'hosted'; user: { id: string; email: string; name: string | null; avatarUrl: string | null }; plan: 'free' | 'pro' | 'studio'; billing: MeBilling; limits: { maxProjects: number; thinkDeeper: boolean; thinkDeeperByDefault?: boolean; storageBytes: number; exportRetentionDays: number | null; canExport?: boolean; freeMp3?: FreeMp3 | null }; admin?: boolean;
    /** Where the sound packs are served (self-hosted); absent: Strudel's CDNs. */
    packsUrl?: string;
    /** Pages changed since this person last accepted them (the "updated" notice). */
    legalUpdated?: ('terms' | 'privacy')[];
    /** Show code (the editor) or the player; null: not chosen yet, asked once. */
    showCode?: boolean | null;
  };

/** The signed-in person, or null when nobody is (hosted mode, signed out). Throws OfflineError when the server is down. */
export async function getMe(): Promise<Me | null> {
  const res = await doFetch('/api/me');
  if (res.status === 401) return null;
  if (!res.ok) throw await failure(res);
  return res.json() as Promise<Me>;
}

/** Show code or the player (kept on the account). */
export const setShowCode = (showCode: boolean) =>
  doFetch('/api/view', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ showCode }) }).then(() => undefined);

/** Ends the session (hosted mode). */
export const signOut = () => doFetch('/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(() => undefined);

const j = async <T,>(res: Response): Promise<T> => {
  if (!res.ok) throw await failure(res);
  return res.json() as Promise<T>;
};
const post = (url: string, body: unknown) =>
  doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** chat.jsonl as the server keeps it. Proposals stored before ids existed have none (see ChatPanel). */
export type StoredChat =
  /** `arabic`: a reply that is Arabic mode's card (the server keeps it as a reply whose text older pages show). */
  | { role: 'user' | 'assistant'; text: string; selection?: Range | null; scope?: string; arabic?: unknown }
  /**
   * `at`: when it was stored. `lands`: stored by a server whose changes are kept by themselves (chat/land.ts).
   * `offer`: a version the server made unasked (the day-3 come-back mail's; its own id): never kept by itself.
   */
  | ({ role: 'proposal' } & Omit<Proposal, 'id'> & { id?: string; at?: string; lands?: boolean; offer?: string | boolean })
  | ({ role: 'decision' } & Decision)
  | ({ role: 'card' } & ChatCard)
  /** "The feel" (chat/FeelCard.tsx): a card with five lines and no picture. */
  | { role: 'card'; feel: Feel; svg?: undefined; alt?: undefined };

/** A save based on a version that is no longer the project's newest (HTTP 409 from PUT or /accept). */
export class StaleVersionError extends Error {
  constructor() {
    super(t('account.error.stale'));
    this.name = 'StaleVersionError';
  }
}

// The newest version this page knows per project: sent as baseVersionId with every save, so the server
// can refuse a save that would silently overwrite newer work from elsewhere. Set when the chat loads the
// open project (trackHead) and after each save from this page; other reads (history, share) leave it.
const heads = new Map<string, string | null>();
export const knownHead = (id: string) => heads.get(id);
export const trackHead = (id: string, versions: VersionMeta[]) => { heads.set(id, versions.at(-1)?.id ?? null); };
const track = <T extends VersionMeta>(id: string) => async (res: Response): Promise<T> => {
  if (res.status === 409) {
    const body = await res.clone().json().catch(() => null);
    if (body?.stale) throw new StaleVersionError();
  }
  const v = await j<T>(res);
  heads.set(id, v.id);
  return v;
};

/** Server settings. The API key itself is never sent back, only its last four characters. */
export type AppSettings = { hasKey: boolean; keyHint: string | null; dailyCapUsd: number; spentTodayUsd: number; fakeAi: boolean; mode?: 'local' | 'hosted' };
const put = (url: string, body: unknown) =>
  doFetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const getSettings = () => doFetch('/api/settings').then(j<AppSettings>);
/** This week's idea and the track this person made from it (chat/weekIdea.ts). Null when the server has none (an older server). */
export const getWeek = () => doFetch('/api/week').then(j<WeekNow>).then((w) => (w && typeof w.week === 'string' && w.idea ? w : null)).catch(() => null);
/**
 * Makes the person's track for the week: a new track (`code`: what the request starts from), marked as the week's.
 * It is not counted in the plan's number of tracks. Throws ServerError `made` (there is one already) or `stale`
 * (the week is over).
 */
export const makeWeekProject = (week: string, name: string, code: string) => post('/api/week/track', { week, name, code }).then(j<{ ok: boolean; made: WeekNow['made']; project: ProjectSummary }>);
/** The slash commands the server offers (none when it has no list). */
export const listCommands = () => doFetch('/api/commands').then(j<SlashCommand[]>).catch(() => [] as SlashCommand[]);
/** An app command ("/export drop") as the editor action it asks for; throws the server's sentence when its words don't fit. */
export const appCommand = (text: string) => post('/api/commands/app', { text }).then(j<AppAction>);
/** Verifies and stores the key on the server (macOS Keychain). Throws the server's message if it is refused. */
export const saveApiKey = (key: string) => put('/api/settings/key', { key }).then(j<AppSettings>);
export const removeApiKey = () => doFetch('/api/settings/key', { method: 'DELETE' }).then(j<AppSettings>);
export const setDailyCap = (dailyCapUsd: number) => put('/api/settings', { dailyCapUsd }).then(j<AppSettings>);
/** Chat can run when a key is stored, or when the server uses the scripted fake model. */
export interface Learning { enabled: boolean; remembered: number; available: boolean }
export const getLearning = () => doFetch('/api/learning').then(j<Learning>);
export const setLearning = (enabled: boolean) => put('/api/learning', { enabled }).then(j<{ enabled: boolean }>);
/** Emails about my track (hosted): the answer given on the sign-up sheet's yes-tick, and the Settings switch that changes it. */
export const getTrackMail = () => doFetch('/api/account/mail').then(j<{ trackMail: boolean }>);
/** With a yes goes the version of the words this page showed (the Settings switch shows the sign-up sheet's own words). */
export const setTrackMail = (trackMail: boolean) => put('/api/account/mail', { trackMail, ...(trackMail ? { version: MAIL_CONSENT_VERSION } : {}) }).then(j<{ trackMail: boolean }>);
/** Push messages (server/src/push/routes.ts). A server from before them answers 404: read as off. */
export type PushInfo = { on: false } | { on: true; publicKey: string; prefs: { friend: boolean; free: boolean }; devices: string[] };
export const getPush = () => doFetch('/api/push').then((r) => (r.status === 404 ? { on: false as const } : j<PushInfo>(r)));
export const savePushSubscription = (sub: PushSubscriptionJSON, timeZone: string | null) => post('/api/push/subscription', { endpoint: sub.endpoint, keys: sub.keys, timeZone }).then(j<{ ok: true }>);
export const deletePushSubscription = (endpoint: string) => doFetch('/api/push/subscription', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint }) }).then(j<{ ok: true }>);
export const setPushPrefs = (prefs: { friend?: boolean; free?: boolean }) => put('/api/push/prefs', prefs).then(j<{ prefs: { friend: boolean; free: boolean } }>);
export const forgetLearning = () => doFetch('/api/learning', { method: 'DELETE' }).then(j<{ forgotten: number }>);
/** One remembered choice (Settings > Learning > See them). */
export interface RememberedDecision { id: string; request: string; outcome: string; reason: string; song: string | null; at: string }
export const listDecisions = () => doFetch('/api/learning/decisions').then(j<{ decisions: RememberedDecision[] }>).then((r) => r.decisions);
export const forgetDecision = (id: string) => doFetch(`/api/learning/decisions/${encodeURIComponent(id)}`, { method: 'DELETE' }).then(j<{ forgotten: boolean }>);
/** Hosted, phones: emails the person a link to open Shawarma on a computer. */
export const emailDesktopLink = () => doFetch('/api/desktop-link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(j<{ sent: boolean }>);
/** Hosted: "Always use the best model" (paid Pro only; `available` is false on Free and during the trial). */
export interface AiModel { alwaysBest: boolean; available: boolean }
export const getAiModel = () => doFetch('/api/ai-model').then(j<AiModel>);
export const setAiModel = (alwaysBest: boolean) => put('/api/ai-model', { alwaysBest }).then(j<AiModel>);

export const chatReady = (s: AppSettings | null) => Boolean(s && (s.hasKey || s.fakeAi));

export const listProjects = () => doFetch('/api/projects').then(j<ProjectSummary[]>);
export const createProject = (name: string, code?: string) => post('/api/projects', { name, code }).then(j<ProjectSummary>);
/** Change a project's display name; its id/folder stay the same. */
export const renameProject = (id: string, name: string) =>
  doFetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) }).then(j<ProjectSummary>);
// Projects: folders of songs with a shared memory and sound palette (server projects/groups.ts)
const sendJson = (url: string, method: string, body?: unknown) =>
  doFetch(url, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
export const listGroups = () => doFetch('/api/groups').then(j<{ groups: SongGroup[] }>).then((r) => r.groups);
export const createGroup = (g: { name: string; memory?: string; sounds?: string[] }) => sendJson('/api/groups', 'POST', g).then(j<SongGroup>);
export const updateGroup = (id: string, g: { name?: string; memory?: string; sounds?: string[]; color?: number | null }) =>
  sendJson(`/api/groups/${id}`, 'PATCH', g).then(j<{ groups: SongGroup[] }>).then((r) => r.groups);
export const deleteGroup = (id: string) => sendJson(`/api/groups/${id}`, 'DELETE').then(j<{ groups: SongGroup[] }>).then((r) => r.groups);
// An album's sound palette: suggest from a description, one role again, add a role, save picks/keeps/swaps
const groupsOut = (r: Response) => j<{ groups: SongGroup[] }>(r).then((x) => x.groups);
export const suggestPalette = (gid: string, description: string) => sendJson(`/api/groups/${gid}/palette`, 'POST', { description }).then(groupsOut);
export const paletteRoleAgain = (gid: string, rid: string, steer?: string) => sendJson(`/api/groups/${gid}/palette/roles/${rid}/again`, 'POST', steer ? { steer } : {}).then(groupsOut);
export const addPaletteRole = (gid: string, name: string) => sendJson(`/api/groups/${gid}/palette/roles`, 'POST', { name }).then(groupsOut);
export const savePalette = (gid: string, roles: { id: string; chosen: number; kept: boolean; swaps?: Record<string, string> }[]) =>
  sendJson(`/api/groups/${gid}/palette`, 'PUT', { roles }).then(groupsOut);
/** Pins a track to the top of the sidebar, or unpins it; returns the track list. */
export const pinProject = (songId: string, pinned: boolean) =>
  sendJson(`/api/projects/${encodeURIComponent(songId)}/pin`, 'PUT', { pinned }).then(j<{ projects: ProjectSummary[] }>).then((r) => r.projects);
/** Moves a track into an album (or out of it, null); returns the track list. */
export const moveToGroup = (songId: string, groupId: string | null) =>
  sendJson(`/api/projects/${encodeURIComponent(songId)}/group`, 'PUT', { groupId }).then(j<{ projects: ProjectSummary[] }>).then((r) => r.projects);
/** `replying`: a reply for this track is still running on the server (a page that left mid-reply finds it here). */
type ProjectData = { code: string; versions: VersionMeta[]; chat: StoredChat[]; replying?: { elapsedMs: number } };
export const getProject = (id: string) => doFetch(`/api/projects/${id}`).then(j<ProjectData>);
const base = (id: string) => (heads.has(id) ? { baseVersionId: heads.get(id) } : {});
/** Saves a manual version. Throws StaleVersionError when the project was saved elsewhere meanwhile. */
export const saveProject = (id: string, code: string, message?: string) =>
  put(`/api/projects/${id}`, { code, message, ...base(id) }).then(track<VersionMeta>(id));
/** Saves Claude's change as an 'ai' version and records the decision on the proposal (when given). */
export const acceptProposal = (id: string, a: { code: string; message: string; proposalId?: string; accepted?: number; total?: number }) =>
  post(`/api/projects/${id}/accept`, { ...a, ...base(id) }).then(track<VersionMeta & { previousVersionId: string | null }>(id));
/** Records a rejected (or later reverted) proposal in the chat, so a reload shows it and Claude is told. */
export const recordDecision = (id: string, d: { proposalId: string; status: 'rejected' | 'reverted'; reason?: string; versionId?: string }) =>
  post(`/api/projects/${id}/decisions`, d).then(j<{ role: 'decision' } & Decision>);
/** Asks the running chat turn to stop; it still sends the edits made so far as a partial proposal. */
export const stopChat = (id: string) => post(`/api/projects/${id}/chat/stop`, {}).then(j<{ stopped: boolean }>);
/** Whether a reply for this track is still on its way into the chat, and for how long it has run (the page lost its stream). */
export const chatStatus = (id: string) => doFetch(`/api/projects/${id}/chat/status`).then(j<{ running: false } | { running: true; elapsedMs: number }>);
/** Adds a message to the reply running now (read at its next step; `accepted: false` = none is reading it). */
export const steerChat = (id: string, steer: { id: string; text: string }) => post(`/api/projects/${id}/chat/steer`, steer).then(j<{ accepted: boolean }>);
/** Takes an added message back before the reply read it. */
export const unsteerChat = (id: string, steerId: string) => post(`/api/projects/${id}/chat/unsteer`, { id: steerId }).then(j<{ removed: boolean }>);
export const getVersion = (id: string, vid: string) => doFetch(`/api/projects/${id}/versions/${vid}`).then(j<{ code: string }>);
/** Names a version (an empty name clears it); returns the project's versions. */
export const renameVersion = (id: string, vid: string, name: string) =>
  doFetch(`/api/projects/${id}/versions/${vid}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) }).then(j<{ versions: VersionMeta[] }>);
/** `typing`: an editor check while typing; the server drops it if a newer one arrives before it runs (409). */
export const inspectCode = (code: string, projectId?: string | null, opts: { typing?: boolean } = {}) =>
  post('/api/inspect', { code, ...(projectId ? { projectId } : {}), ...(opts.typing ? { typing: true } : {}) }).then(j<InspectReport>);
/** What a clip export ("Video for TikTok") shows: the server picks the window and the notes, and the mark. */
export interface ClipPlan {
  fromCycle: number; toCycle: number; fromSec: number; toSec: number; section: string | null; cps: number;
  fps: number; width: number; height: number; name: string; maker: string | null;
  mark: { title: string; line: string } | null; canHideMark: boolean;
  notes: { t: number; d: number; sound: string; note?: string | number }[];
}
export const clipPlan = (id: string, code: string, cps: number, mark: boolean) =>
  post(`/api/projects/${encodeURIComponent(id)}/clip/plan`, { code, cps, mark }).then(j<ClipPlan>);
/** Server pre-flight before a song runs in the page: `hang` when it never finished (see /api/precheck). */
export const precheckCode = (code: string) => post('/api/precheck', { code }).then(j<{ ok: boolean; hang?: boolean; error?: string }>)
  .then((r) => ({ hang: Boolean(r.hang), ...(r.error ? { error: r.error } : {}) }));
/** Sends a browser-side analysis back to the waiting chat turn; throws the server's {error} on non-OK. */
export const postAnalysis = (requestId: string, body: AnalysisReport | { error: string }) =>
  post(`/api/analysis/${requestId}`, body).then(j<{ ok: boolean }>);
export interface ExportResult {
  /** Absent on Free: the download is an MP3. */
  wav?: string;
  /** On Free: this month's MP3s after this one. */
  freeMp3?: FreeMp3;
  mp3: string;
  /** Peak of the written WAV (the server normalises to -1 dBFS; floor for silence). */
  peakDb: number;
  small?: { path: string; kbps: number; channels: 1 | 2; bytes: number; fits: boolean; note?: string };
  /** Set by exportSong when a continuous sound forced long single-piece renders (more memory). */
  longRender?: boolean;
}

/** Bytes per upload request; the server caps one chunk at 64 MB. */
export const UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024;

const littleEndian = new Uint8Array(new Float32Array([1]).buffer)[3] === 0x3f;

/** Interleaves channels into little-endian float32 PCM bytes. */
export function interleaveF32(chs: Float32Array[]): Uint8Array {
  if (!littleEndian) throw new Error('big-endian platforms are not supported for export');
  const n = chs[0]?.length ?? 0, nc = chs.length;
  const out = new Float32Array(n * nc);
  for (let c = 0; c < nc; c++) { const ch = chs[c]; for (let i = 0; i < n; i++) out[i * nc + c] = ch[i]; }
  return new Uint8Array(out.buffer);
}

/**
 * Export upload as raw float32 PCM, chunk by chunk as the render produces it. `start` gets a fresh
 * upload id from the server (its own temp file, so concurrent exports never collide), then
 * offset-checked PUTs of at most ~16 MB follow. The server tracks the peak while writing; `finish`
 * has it write the normalised (-1 dBFS) 24-bit WAV + MP3 (+ small copy). Nothing song-sized is kept
 * in the browser.
 */
export async function startExportUpload(id: string, name?: string, clip = false) {
  const base = `/api/projects/${encodeURIComponent(id)}/exports`;
  // without a name the server derives a safe one from the project (any folder name works)
  const { uploadId } = await post(`${base}/start`, { ...(name === undefined ? {} : { name }), ...(clip ? { clip: true } : {}) }).then(j<{ uploadId: string }>);
  const target = `${base}/${encodeURIComponent(uploadId)}`;
  let offset = 0;
  let videoOffset = 0;
  const put = async (bytes: Uint8Array) => {
    const res = await doFetch(`${target}/f32?offset=${offset}`, {
      method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes as BlobPart as BodyInit,
    });
    const { size } = await j<{ size: number }>(res);
    if (size !== offset + bytes.length) throw new Error(`upload out of sync at byte ${size}`);
    offset = size;
  };
  return {
    uploadId,
    async push(chs: Float32Array[]) {
      const bytes = interleaveF32(chs);
      const step = UPLOAD_CHUNK_BYTES - (UPLOAD_CHUNK_BYTES % (4 * chs.length));
      for (let i = 0; i < bytes.length; i += step) await put(bytes.subarray(i, Math.min(bytes.length, i + step)));
    },
    /** `credit`: false asks for no credit line in the tags (the server keeps it unless the plan may hide it); unset: on. */
    finish(o: { sampleRate: number; channels: number; small?: boolean; credit?: boolean }): Promise<ExportResult> {
      return post(`${target}/finish`, { format: 'f32', sampleRate: o.sampleRate, channels: o.channels, small: Boolean(o.small), ...(o.credit === false ? { credit: false } : {}) }).then(j<ExportResult>);
    },
    /** A clip export's encoded video (appended in order, like the audio). */
    async pushVideo(bytes: Uint8Array) {
      for (let i = 0; i < bytes.length; i += UPLOAD_CHUNK_BYTES) {
        const part = bytes.subarray(i, Math.min(bytes.length, i + UPLOAD_CHUNK_BYTES));
        const res = await doFetch(`${target}/video?offset=${videoOffset}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: part as BlobPart as BodyInit });
        const { size } = await j<{ size: number }>(res);
        if (size !== videoOffset + part.length) throw new Error(`video upload out of sync at byte ${size}`);
        videoOffset = size;
      }
    },
    /** A clip export: the video and the audio become one MP4 on the server. */
    finishVideo(o: { sampleRate: number; channels: number; codec: 'h264' | 'ivf'; fps: number; credit?: boolean }): Promise<{ mp4: string; peakDb: number }> {
      return post(`${target}/finish`, { format: 'f32', sampleRate: o.sampleRate, channels: o.channels, video: { codec: o.codec, fps: o.fps }, ...(o.credit === false ? { credit: false } : {}) }).then(j<{ mp4: string; peakDb: number }>);
    },
    /** Drops a partial upload (render failed or reported missing sounds). */
    abort: () => doFetch(target, { method: 'DELETE' }).then(() => undefined, () => undefined),
  };
}

export async function streamChat(
  id: string,
  body: { code: string; selection: Range | null; message: string; deep: boolean; scope?: string; takeover?: boolean; style?: 'explain' | 'short'; intent?: 'board'; /** First sound fast (chat/useFastSound.ts). */ starter?: true; steps?: true; arabic?: ArabicPicks },
  onEvent: (e: ChatEvent) => void,
  signal?: AbortSignal,
) {
  const res = await doFetch(`/api/projects/${id}/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok) throw await failure(res);
  if (!res.body) throw new Error('no stream');
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  while (!signal?.aborted) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) if (line.startsWith('data: ')) onEvent(JSON.parse(line.slice(6)));
  }
}

// ---- project samples (<project folder>/samples/<folder>/<file> in the server file store) ----
export interface ProjectSamples {
  folders: { name: string; files: { name: string; size: number }[] }[];
  /** The generated strudel.json as the song runtime fetches it (local server, tokenised path). */
  mapUrl: string;
  /** Changes whenever a file does (cache-busts the runtime's sample buffers). */
  version: string;
  limits: { maxBytes: number; maxFiles: number; extensions: string[] };
}
const samplesBase = (id: string) => `/api/projects/${encodeURIComponent(id)}/samples`;
export const listSamples = (id: string) => doFetch(samplesBase(id)).then(j<ProjectSamples>);
/** Uploads one audio file into `folder` (the server makes both names safe and checks type and size). */
export const uploadSample = (id: string, folder: string, file: Blob, name: string) =>
  doFetch(`${samplesBase(id)}/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`, {
    method: 'PUT', body: file, headers: { 'content-type': file.type || 'application/octet-stream' },
  }).then(j<ProjectSamples & { added: { folder: string; file: string } }>);
export const deleteSample = (id: string, folder: string, file?: string) =>
  doFetch(`${samplesBase(id)}/${encodeURIComponent(folder)}${file ? `/${encodeURIComponent(file)}` : ''}`, { method: 'DELETE' }).then(j<ProjectSamples>);

// ---- "Pass the track": the friends' versions of a shared track that were sent back to its maker (friend/) ----

/** A friend's version on offer to the maker: the code, the shared track it was made from, the taps (null: a change in words), a public name when the friend has one. */
export interface FriendVersion { id: string; madeAt: string; code: string; baseCode: string; taps: Taps | null; by: string | null; seen: boolean }
const friendApi = (id: string) => `/api/projects/${encodeURIComponent(id)}/share/versions`;
export const listFriendVersions = (id: string) => doFetch(friendApi(id)).then(j<{ versions: FriendVersion[]; more: number }>);
export const markFriendVersionsSeen = (id: string, ids: string[]) => post(`${friendApi(id)}/seen`, { ids }).then(j<{ ok: true }>);
/** "Keep mine" or a report: the version leaves the maker's list. */
export const answerFriendVersion = (id: string, vid: string, decision: 'mine' | 'report') => post(`${friendApi(id)}/${encodeURIComponent(vid)}/decision`, { decision }).then(j<{ ok: true }>);
/** "Keep theirs": the friend's code becomes a new version of the track (the normal version path: a stale save is refused). */
export const keepFriendVersion = (id: string, vid: string) =>
  post(`${friendApi(id)}/${encodeURIComponent(vid)}/decision`, { decision: 'theirs', ...base(id) }).then(async (res) => {
    if (res.status === 409 && (await res.clone().json().catch(() => null))?.stale) throw new StaleVersionError();
    const kept = await j<{ version: VersionMeta; previousVersionId: string | null; code: string }>(res);
    heads.set(id, kept.version.id);
    return kept;
  });
/** The tracks (by id) with versions from friends the maker has not seen yet: the dot in My tracks. */
export const friendVersionDots = () => doFetch('/api/account/friend-versions').then(j<{ tracks: Record<string, number> }>).then((r) => r.tracks);
