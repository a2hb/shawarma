// The chat as a list of items, the state of each proposal card, and the quick-action suggestions.
// Pure functions, so they are unit-tested without React.
import { friendlyApiError, type ArabicCard, type Decision, type Feel, type InspectReport, type Proposal, type Range } from '@shawarma/shared';
import { isArabicCard } from '../arabic/state';
import type { StoredChat } from '../api';
import { t } from '../i18n';
import { allowanceOut } from '../account/billingApi';
import { shortLabels } from '../songs/parts';
import { asFeel } from './feel';

export { asFeel, FEEL_LINES } from './feel';

export type Item =
  | { kind: 'user'; text: string; selection: Range | null; scope?: string; /** just sent: glides up from the message box */ fresh?: boolean }
  /** `tools`: the turn's tool activity in plain words (toolLine), each with the raw name and summary as `detail`. */
  | { kind: 'assistant'; text: string; tools: { text: string; detail: string }[]; cost?: number; stopped?: boolean; waitingFor?: string; canTakeOver?: boolean }
  /** `live`: still being written (proposal_partial events), not yet actionable. */
  /**
   * `stored`: read from the stored chat (not streamed in this visit): when it was stored, and whether the server that
   * stored it marks its changes as kept by themselves (land.ts).
   */
  | { kind: 'proposal'; proposal: Proposal; live?: boolean; stored?: { at?: string; lands?: boolean; /** an offered version (land.ts isOffer): never kept by itself */ offer?: boolean } }
  /** `auth`: the API key was refused, so the item links to Settings. */
  /** `own`: the person's own slip (a mistyped command), not a problem to report. */
  | { kind: 'error'; text: string; auth?: boolean; upgrade?: boolean; own?: boolean }
  /** A picture the server drew for the chat (e.g. what the assistant heard). */
  | { kind: 'card'; svg: string; alt: string }
  /** Arabic mode's card under a reply (arabic/ArabicReply.tsx). `fresh`: arrived in this visit (counted once). */
  | { kind: 'arabic'; card: ArabicCard; fresh?: boolean }
  /** "The feel": what the reply aims for when the request named an artist or a known work. */
  | { kind: 'feel'; feel: Feel };

/** An error item with the API's raw text turned into a plain sentence (see shared/apiErrors.ts). */
export function errorItem(raw: string, auth = false): Item {
  const f = friendlyApiError(raw);
  return { kind: 'error', text: f.message, ...(auth || f.auth ? { auth: true } : {}) };
}

/** Id of a proposal stored before proposals had ids: its position in chat.jsonl (as the server derives it). */
export const legacyId = (index: number) => `legacy-${index}`;

/**
 * A card arriving mid-turn goes above the reply being written, as it is stored (role 'card' is written
 * when it arrives, the reply's text when the turn ends): the picture first, then what Shawarma says about it.
 */
export function withCard(items: Item[], card: { svg: string; alt: string }): Item[] {
  const at = items.length && items.at(-1)!.kind === 'assistant' ? items.length - 1 : items.length;
  return [...items.slice(0, at), { kind: 'card', ...card }, ...items.slice(at)];
}

/** The feel card of the reply being written goes above it, as it is stored (and as a picture does, withCard); a reply has one at most. */
export function withFeel(items: Item[], feel: Feel): Item[] {
  const from = items.map((x) => x.kind).lastIndexOf('user');
  if (items.slice(from + 1).some((x) => x.kind === 'feel')) return items;
  // above this turn's reply, also when the change being written already follows it (the edit comes in the same step)
  const reply = items.findIndex((x, i) => i > from && x.kind === 'assistant');
  const at = reply < 0 ? items.length : reply;
  return [...items.slice(0, at), { kind: 'feel', feel }, ...items.slice(at)];
}

/** Where the feel card that still has its buttons is: the newest reply's, or -1 (the person asked for something else since). */
export function liveFeelAt(items: readonly Item[]): number {
  const at = items.map((x) => x.kind).lastIndexOf('feel');
  return at >= 0 && !items.slice(at + 1).some((x) => x.kind === 'user') ? at : -1;
}

/** Items to show and the newest decision per proposal, from chat.jsonl. */
export function fromStoredChat(chat: StoredChat[]): { items: Item[]; decisions: Map<string, Decision> } {
  const items: Item[] = [];
  const decisions = new Map<string, Decision>();
  chat.forEach((m, i) => {
    if (m.role === 'decision') {
      const { role: _, ...d } = m;
      decisions.set(d.proposalId, d);
    } else if (m.role === 'proposal') {
      const { role: _, at, lands, offer, ...p } = m;
      items.push({
        kind: 'proposal',
        proposal: { ...p, id: p.id ?? legacyId(i), summary: Array.isArray(p.summary) ? p.summary : [] },
        stored: { ...(typeof at === 'string' ? { at } : {}), ...(lands === true ? { lands: true } : {}), ...(offer ? { offer: true } : {}) },
      });
    } else if (m.role === 'card') {
      if (typeof m.svg === 'string') items.push({ kind: 'card', svg: m.svg, alt: typeof m.alt === 'string' ? m.alt : '' });
      else { const feel = asFeel((m as { feel?: unknown }).feel); if (feel) items.push({ kind: 'feel', feel }); }
    } else if (m.role === 'user') {
      items.push({ kind: 'user', text: m.text, selection: m.selection ?? null, ...(m.scope ? { scope: m.scope } : {}) });
    } else if (m.role === 'assistant' && isArabicCard(m.arabic)) {
      items.push({ kind: 'arabic', card: m.arabic });
    } else if (m.text.startsWith('[error] ')) {
      items.push(errorItem(m.text.slice('[error] '.length)));   // a failed turn, as the server stores it
    } else {
      items.push({ kind: 'assistant', text: m.text, tools: [] });
    }
  });
  return { items, decisions };
}

export type CardStatus = 'live' | 'pending' | 'superseded' | 'accepted' | 'rejected' | 'reverted';

/**
 * Only the newest proposal can be pending: an older one without a decision is superseded (its base is
 * out of date and Claude has moved on). Decided ones show their decision.
 */
export function cardStatuses(items: Item[], decisions: Map<string, Decision>): Map<string, CardStatus> {
  const out = new Map<string, CardStatus>();
  const proposals = items.filter((it): it is Extract<Item, { kind: 'proposal' }> => it.kind === 'proposal');
  const newest = proposals.filter((p) => !p.live).at(-1)?.proposal.id;
  for (const p of proposals) {
    const id = p.proposal.id;
    const d = decisions.get(id);
    out.set(id, p.live ? 'live' : d ? d.status : id === newest ? 'pending' : 'superseded');
  }
  return out;
}

/** Adds or updates the live (still streaming) proposal with this id. */
export function upsertLive(items: Item[], p: Proposal): Item[] {
  const i = items.findIndex((it) => it.kind === 'proposal' && it.proposal.id === p.id);
  if (i < 0) return [...items, { kind: 'proposal', proposal: p, live: true }];
  const copy = [...items];
  copy[i] = { kind: 'proposal', proposal: p, live: true };
  return copy;
}

/** The final proposal replaces its live version (or is added at the end). */
export function settleProposal(items: Item[], p: Proposal): Item[] {
  const rest = items.filter((it) => !(it.kind === 'proposal' && it.proposal.id === p.id));
  return [...rest, { kind: 'proposal', proposal: p }];
}

/** Section-aware suggestions for the composer, e.g. "Add a breakdown after Verse 2". */
export function quickActions(report: InspectReport | null): string[] {
  const sections = report?.map?.sections ?? [];
  // as the player shows them: a word every name starts with ("scene: Tavern") is left out
  const raw = shortLabels(sections.map((s) => s.label ?? '')).at(-1)?.trim();
  // a label taken from code (e.g. "stack(pad, drone)") reads badly in a sentence: use its number
  const last = raw && !/[()[\],."'`=]/.test(raw) && raw.length <= 28 ? raw : sections.length ? t('chat.quick.section', { n: sections.length }) : undefined;
  const failing = Boolean(report && (!report.ok || report.issues.length > 0));
  return [
    ...(failing ? [t('chat.quick.fix')] : []),
    t('chat.quick.drums'),
    last ? t('chat.quick.breakdownAfter', { section: last }) : t('chat.quick.breakdown'),
    t('chat.quick.muddy'),
  ];
}

/** "$0.012": small amounts keep three decimals, larger ones (and nothing at all) two. */
export const usd = (n: number) => `$${n > 0 && n < 1 ? n.toFixed(3) : n.toFixed(2)}`;

/** The message box after a sound is picked in the Sounds tab: "Add `a`", then "… and `b`". */
export function withSound(draft: string, code: string): string {
  const head = draft.trimEnd();
  return head ? t('chat.sound.and', { draft: head, code }) : t('chat.sound.add', { code });
}

/**
 * One line of tool activity under an assistant reply, in plain words, from the tool's name and the summary
 * server/src/ai/agent.ts sends. Null for edits: the proposal card under the reply lists each one.
 */
export function toolLine(name: string, summary: string): string | null {
  switch (name) {
    case 'check_code': {
      const auto = summary.startsWith('auto-check: ');
      const rest = auto ? summary.slice('auto-check: '.length) : summary;
      const n = /^(\d+) (?:notes|issues)$/.exec(rest);
      if (n) return n[1] === '0' ? t('chat.tool.checkedOk') : t('chat.tool.checkedWarnings', { count: Number(n[1]) });
      if (rest === 'errors found') return auto ? t('chat.tool.doesNotRun') : t('chat.tool.doesNotRunYet');
      if (/does not run, fixing it$/.test(rest)) return t('chat.tool.fixing');
      break;
    }
    case 'propose_edit': return null;
    case 'query_events': return t('chat.tool.events');
    case 'request_audio_analysis': {
      const m = /^rendering ([\d.]+)-([\d.]+)s$/.exec(summary);
      if (m) return t('chat.tool.listened', { from: m[1], to: m[2] });
      break;
    }
    case 'search_examples': {
      const m = /^\d+ examples for (".*")$/.exec(summary);
      if (m) return t('chat.tool.examples', { what: m[1] });
      break;
    }
  }
  return `${name}: ${summary}`;
}

/** The hosted refusals that are plan limits (not failures): chat waits for a reset or an upgrade. */
export const LIMIT_CODES: ReadonlySet<string> = new Set(['pro_required', 'allowance', 'global_cap', 'trial_cap', 'taste_cap']);

/** A plan limit that stops chat for now: the server's sentence, and whether "Start trial" helps. */
export interface ChatLimit { code: string; message: string; canUpgrade: boolean }

/** The limit the billing status reports before any message is sent (the free replies or the allowance used, a daily pause). */
export function limitFromStatus(s: { ok: boolean; code?: string; message?: string; canUpgrade: boolean; paused?: ChatLimit; resetsAt?: string; trial?: boolean; trialEndsAt?: string | null } | null | undefined): ChatLimit | null {
  if (!s) return null;
  if (!s.ok && s.code && s.message) return { code: s.code, message: allowanceOut(s) ?? s.message, canUpgrade: s.canUpgrade };
  return s.paused ?? null;
}

/**
 * A refused message, taken back out of the chat: the turn's empty reply and the person's own message
 * go (the limit card says what happened), unless the reply had started. Returns the items and the
 * message's text to put back in the composer.
 */
export function withdrawRefused(items: Item[]): { items: Item[]; text: string | null } {
  let x = items;
  const last = x.at(-1);
  if (last?.kind === 'assistant' && !last.text && !last.tools.length && last.cost === undefined) x = x.slice(0, -1);
  const user = x.at(-1);
  if (user?.kind === 'user') return { items: x.slice(0, -1), text: user.text };
  return { items: x, text: null };
}

/** Messages added while a reply ran, now read by it: shown where they were read, just above that reply. */
export function withSteered(items: Item[], texts: string[]): Item[] {
  if (!texts.length) return items;
  const added: Item[] = texts.map((text) => ({ kind: 'user', text, selection: null }));
  let at = items.length;
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'assistant') { at = i; break; }
  return [...items.slice(0, at), ...added, ...items.slice(at)];
}
