import type { ArabicCard } from './arabic';
export interface Range { from: number; to: number }

export interface Section {
  index: number; label: string; startCycle: number; cycles: number; startSec: number; endSec: number;
}
export interface SongMap { cps: number; totalCycles: number; durationSec: number; sections: Section[] }

export type IssueKind = 'eval_error' | 'shadowed_name' | 'no_events' | 'empty_section' | 'missing_note' | 'unknown_sound' | 'truncated' | 'multiple_arrange'
  /** shared/ast.ts: a pattern another one replaces */
  | 'unplayed'
  /** shared/harmony.mjs: a pitched part off the shared chord cycle, notes of two parts clashing, onsets that flam */
  | 'harmony_drift' | 'clash' | 'flam';
export interface Issue { kind: IssueKind; message: string }

export interface InspectReport {
  ok: boolean;
  error?: string;
  map: SongMap | null;           // null when the code has no arrange()
  checkedCycles: number;         // cycles queried completely (from cycle 0)
  /** set when a limit stopped the check early; sections from uncheckedFromSec on were not (fully) checked */
  truncated?: boolean;
  uncheckedFromSec?: number;
  issues: Issue[];
  sectionEventCounts: number[];  // one per section (or one entry when map is null)
  sounds: string[];              // distinct sound names used
}

export interface EventRow { cycle: number; sec: number; sound: string; note?: string | number; gain?: number }

/** Result of an event query. `clipped` is never silent: it says why and how far the listing goes. */
export type EventQuery =
  | { events: EventRow[]; clipped: false }
  | { events: EventRow[]; clipped: true; reason: 'cycles' | 'events' | 'time' | 'rows'; checkedToCycle: number; totalMatching: number | null; note: string };

/**
 * How a stretch sounds (app/src/audio/tone.ts): loudness in LUFS (K-weighted, ungated), each band's share
 * of the energy (bass < 150 Hz, low-mids ~300 Hz, mids ~1.5 kHz, highs > 5 kHz; they sum to 1), stereo width
 * (side energy over mid + side: 0 = mono), onsets per second and crest factor (peak over RMS, dB).
 */
export interface ToneLevels {
  lufs: number;
  bands: { bass: number; lowMid: number; mid: number; high: number };
  width: number;
  onsetsPerSec: number;
  crestDb: number;
}
export interface SectionLevels { label: string; peakDb: number; rmsDb: number; clipped: number; startSec?: number; endSec?: number; tone?: ToneLevels }
export interface AnalysisReport { fromSec: number; toSec: number; peakDb: number; clipped: number; sections: SectionLevels[]; tone?: ToneLevels }

/**
 * Claude's suggested change, as streamed and as kept in chat.jsonl (role 'proposal'). `partial`: the turn
 * was stopped and these are the edits made until then. `selection`: the range of baseCode the request was
 * limited to. `check`: the automatic check after the last edit (kept out of the summary).
 */
export interface Proposal {
  id: string;
  baseCode: string;
  code: string;
  summary: string[];
  partial?: boolean;
  selection?: Range | null;
  check?: string;
}

/**
 * A slash command as the server lists it (GET /api/commands): the editor shows these when a message starts
 * with "/", and knows nothing else about them. `runs`: 'chat' commands are sent as the message; 'app' ones
 * are turned into an AppAction by the server (POST /api/commands/app). `locked`: why it can't be used (a plan).
 */
export interface SlashCommand { name: string; group: string; hint: string; example: string; runs: 'chat' | 'app'; needsArgs?: boolean; locked?: string }
/** The editor's own actions a command can ask for (no AI): the same as its buttons. */
export type AppAction =
  | { type: 'export'; section?: string; small?: boolean }
  | { type: 'save'; message?: string }
  | { type: 'play'; section?: string }
  | { type: 'tempo'; bpm: number };

/** A picture in the chat: a self-contained SVG (shown as an image, so nothing in it runs) and its words for screen readers. */
export interface ChatCard { svg: string; alt: string }

/** The feel a reply aims for when the request names an artist or a known work: five plain lines, no names. */
export interface Feel { tempo: string; groove: string; key: string; sounds: string; mood: string }

export type ChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool'; name: string; summary: string }
  | ({ type: 'proposal' } & Proposal)
  | { type: 'analysis_request'; requestId: string; fromSec: number; toSec: number; code: string }
  /** A picture for the chat (an SVG the server drew, e.g. what the assistant heard); kept in chat.jsonl as role 'card'. */
  | ({ type: 'card' } & ChatCard)
  /**
   * "The feel": the request named an artist, a band, a known track, a film or a game, and this is what the reply aims
   * for, in five plain lines (never the name). Kept with the chat as a role 'card' entry with `feel`.
   */
  | ({ type: 'feel' } & Feel)
  /** Suggestions the reply offers, shown as chips that fill the message box. */
  | { type: 'chips'; items: string[] }
  /** Arabic mode (arabic.ts): what the reply used and the server's check of its notes; kept in chat.jsonl as role 'arabic'. */
  | { type: 'arabic'; card: ArabicCard }
  | { type: 'done'; costUsd: number; spentTodayUsd: number; stopped?: boolean }
  | {
    type: 'error'; message: string;
    /**
     * `auth`: the API key was refused (local mode). Hosted mode, when a limit stopped the turn:
     * `pro_required`, `allowance`, `global_cap`, `trial_cap` or `taste_cap` (the same codes as the refusals before a turn).
     */
    code?: 'auth' | 'pro_required' | 'allowance' | 'global_cap' | 'trial_cap' | 'taste_cap';
    /** Hosted: offer "Start 7-day free trial" next to the message. */
    canUpgrade?: boolean;
  }
  /**
   * Messages the person added while this reply ran (POST .../chat/steer) that the assistant has now read, by the
   * ids the app gave them; any it did not read before the reply ended, the app sends next.
   */
  | { type: 'steered'; ids: string[] }
  /** The edits so far, sent after each edit while the turn is still running (superseded by 'proposal'). */
  | { type: 'proposal_partial'; id: string; baseCode: string; code: string; summary: string[]; selection?: Range | null }
  /**
   * First sound fast: a new track's first request, when the page asks for it (`starter` in the chat's body). The first
   * event of the reply: a shipped groove in the asked style, picked by keyword with no AI call, for the page to play
   * while the reply is written. Never saved, never the model's code.
   */
  | ({ type: 'starter' } & StarterGroove)
  /**
   * A step of the reply that plays (the page asked with `steps`): the edits so far, after the same check a finished
   * change gets said the code runs. `n` counts the steps of this reply from 1; `afterMs` is the time since the reply
   * began on the server. The page plays it at the next bar line; 'proposal' is still the change that is kept.
   */
  | { type: 'step'; id: string; n: number; afterMs: number; baseCode: string; code: string; summary: string[]; selection?: Range | null };

/** A shipped groove to play at once (server: ai/starter.ts). `id`: 'beat' is the simple beat every new track starts as. */
export interface StarterGroove { id: string; style: string; bpm: number; code: string }

/** What the user did with a proposal (chat.jsonl role 'decision'); the newest decision for a proposal wins. */
export interface Decision {
  proposalId: string;
  status: 'accepted' | 'rejected' | 'reverted';
  /** Hunks taken / offered (accepted only). */
  accepted?: number;
  total?: number;
  /** The version the accept (or revert) wrote, and the head before it. */
  versionId?: string;
  previousVersionId?: string | null;
  reason?: string;
}

/** `id` is a filesystem-safe slug of the name; `name` is the display name as the user typed it. */
/** A track. `groupId`: the album it is in, if any; `pinnedAt`: pinned to the top of the sidebar. */
export interface ProjectSummary { id: string; name: string; updatedAt: string; groupId?: string; pinnedAt?: string }
/** A Project: songs that share a memory and a sound palette (GET /api/groups). */
/** `color`: one of the six track colours (1-6), shown as a dot by the album and its songs; null for none. */
export interface SongGroup { id: string; name: string; memory: string; sounds: string[]; palette: Palette; color?: number | null; songs: number; updatedAt: string }
/** An album's sound palette (server projects/palette.ts): one pick per role, with alternatives. */
export interface PaletteOption { label: string; kit?: string; pieces?: Record<string, string>; sound?: string }
export interface PaletteRole { id: string; name: string; kind: 'kit' | 'sound'; options: PaletteOption[]; chosen: number; kept: boolean; swaps?: Record<string, string> }
export interface Palette { description: string; roles: PaletteRole[] }
/** `n`: the version's number (V1 is the first); `name`: the person's own name for it, if any. */
export interface VersionMeta { id: string; createdAt: string; source: 'ai' | 'manual'; message: string; n?: number; name?: string }
