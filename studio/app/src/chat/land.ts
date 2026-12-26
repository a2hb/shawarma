// "The change lands": a finished change is kept by itself, and a reply the page lost (the phone slept, the
// connection dropped) is picked up from the server. The pure parts, unit-tested without React.
import type { Decision, Proposal } from '@shawarma/shared';
import type { CardStatus, Item } from './chatModel';
import { soundIn } from '../player/partName';
import { t } from '../i18n';

/** "0:12": the wait so far. */
export const waitClock = (sec: number) => `${Math.floor(Math.max(0, sec) / 60)}:${String(Math.floor(Math.max(0, sec) % 60)).padStart(2, '0')}`;

/**
 * What the wait says Shawarma is doing. The server names its edits as it makes them ("softer drums"): the newest
 * one that names a sound gives "Changing the drums…". Before any edit, or when none names a sound, a plain line:
 * never a part the server did not name.
 */
export function waitWords(summary: readonly string[]): string {
  for (let i = summary.length - 1; i >= 0; i--) {
    const part = soundIn(summary[i]);
    if (part) return t('chat.wait.changing', { part: part.toLocaleLowerCase() });
  }
  return t('chat.wait.generic');
}

/** What the page knows when it decides: the changes that arrived in this visit, and when the track was last saved. */
export interface LandRule {
  /** Proposals this page saw arrive (down the stream, or picked up after waiting for the reply). */
  arrivedHere: ReadonlySet<string>;
  /** `createdAt` of the track's newest version; null: no version yet. */
  newestVersionAt: string | null;
}

/**
 * An offered version: one the server made unasked (the day-3 come-back mail's new version of the track, stored with
 * `offer`). A machine-made change is NEVER saved into a person's track by itself, whatever else it carries: the chat
 * shows its card, and only the person's own tap on "Keep this version" saves it.
 */
export const isOffer = (it: Item): boolean => it.kind === 'proposal' && Boolean(it.stored?.offer);

/**
 * Whether an undecided change is kept by itself. One that arrived in this visit: yes. One found in the stored chat
 * only when all three hold:
 *  - it is whole: the edits of a stopped or cut reply (`partial`) are not saved behind the person's back;
 *  - it is newer than the track's newest version: the person has not saved anything since it was made.
 */
export function landsByItself(it: Extract<Item, { kind: 'proposal' }>, rule: LandRule): boolean {
  if (isOffer(it)) return false;
  if (!it.stored || rule.arrivedHere.has(it.proposal.id)) return true;
  if (!it.stored.lands || it.proposal.partial) return false;
  if (rule.newestVersionAt === null) return true;
  const made = it.stored.at ? Date.parse(it.stored.at) : NaN;
  return made > Date.parse(rule.newestVersionAt);   // false when either time is missing or unreadable
}

/**
 * The finished change that is not kept yet: the newest proposal, when nothing was decided on it. With `rule`, only
 * one that is kept by itself (landsByItself).
 */
export function toLand(items: readonly Item[], statuses: ReadonlyMap<string, CardStatus>, rule?: LandRule): Proposal | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== 'proposal' || it.live) continue;
    if (statuses.get(it.proposal.id) !== 'pending') return null;
    return !rule || landsByItself(it, rule) ? it.proposal : null;
  }
  return null;
}

/** The request a change answered (the person's message before it): what "Try another" asks again. */
export function requestOf(items: readonly Item[], proposalId: string): string | null {
  const at = items.findIndex((it) => it.kind === 'proposal' && it.proposal.id === proposalId);
  // an offered version answered no request: the message before it is an old one of the person's, and asking it again
  // would spend one of their free changes
  if (at < 0 || isOffer(items[at])) return null;
  for (let i = at - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === 'proposal') return null;   // an earlier change's request, not this one's
    if (it.kind === 'user') return it.text;
  }
  return null;
}

/** Whether the server has the message: the stored chat has more of the person's messages than before it was sent. */
export const arrived = (before: readonly Item[], stored: readonly Item[]) =>
  stored.filter((it) => it.kind === 'user').length > before.filter((it) => it.kind === 'user').length;

/**
 * Whether the stored chat holds a reply that `before` did not: Shawarma's words, a change or an error. A page that
 * waited for a reply and finds none reads the chat again a little later (during a deploy the new server can say
 * "not running" while the old one still writes the reply it was cut in).
 */
export function replied(before: readonly Item[], stored: readonly Item[]): boolean {
  const n = (x: readonly Item[]) => x.filter((it) => (it.kind === 'assistant' && it.text !== '') || it.kind === 'error' || (it.kind === 'proposal' && !it.live)).length;
  return n(stored) > n(before);
}

/** The proposals in `now` that `before` did not have: the ones a picked-up reply brought. */
export function newProposals(before: readonly Item[], now: readonly Item[]): string[] {
  const known = new Set(before.flatMap((it) => (it.kind === 'proposal' && !it.live ? [it.proposal.id] : [])));
  return now.flatMap((it) => (it.kind === 'proposal' && !known.has(it.proposal.id) ? [it.proposal.id] : []));
}

/** A change that was kept can be undone from the bar: its accept wrote a version on top of an earlier one. */
export const canUndo = (d: Decision | undefined): d is Decision & { versionId: string; previousVersionId: string } =>
  Boolean(d && d.status === 'accepted' && d.versionId && d.previousVersionId);
