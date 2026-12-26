// Stored model conversations are replayed verbatim on the next chat message. The replayed prefix must
// stay byte-identical (thinking blocks are bound to the exact conversation that produced them), so we
// never drop or rewrite messages in the middle or at the start of a history: we only close its tail.
// A history that outgrows the cap is not trimmed either: it is replaced by a NEW conversation that
// starts with a compact text recap of the old one (no thinking blocks, nothing replayed).

/** When a stored history grows beyond this many messages it is replaced by a recap conversation. */
export const MAX_HISTORY_MESSAGES = 40;

/** Text of the assistant message appended when a turn ended without a final assistant reply. */
export const INCOMPLETE_TURN_NOTE = '(This turn ended before I wrote a final reply: the tool-round limit, an error or a cut-off stopped it.)';
/**
 * Closing note for a turn the user stopped: its completed tool rounds are kept, and the edits made until
 * then were offered to the user as a partial proposal (the next request says what they did with it).
 */
export const ABORTED_TURN_NOTE = '(The user stopped this turn before I finished. The edits I had made so far were offered to them as a partial proposal, not applied; the next request shows the current code.)';
/**
 * Put before the next request when a turn was stopped after its final text was already in the history
 * (so no closing note could be added without rewriting the model's own last message).
 */
/** Settings > Replies > Short: the reply in ASD-STE100 Simplified Technical English, with as few words as it needs. */
export const SHORT_REPLY_NOTE = 'NOTE: The user chose short replies. Write every word you show them (the reply and the change summary) in ASD-STE100 Simplified Technical English: sentences of 20 words or fewer, one fact or instruction in each, common words, active voice, no jargon. Use as few words as possible: at most three short sentences or a short "- " list. Do not explain unless they ask.';

export const PREVIOUS_TURN_STOPPED_NOTE = 'NOTE: The user stopped your previous turn before it finished. Your edits from it were offered as a partial proposal, not applied automatically; the CURRENT CODE below is authoritative.';

type Msg = { role: string; content: unknown };

const isEmptyAssistant = (m: Msg) =>
  m.role === 'assistant' && (m.content === '' || (Array.isArray(m.content) && m.content.length === 0));
const hasToolUse = (m: Msg) =>
  m.role === 'assistant' && Array.isArray(m.content) && m.content.some((b: any) => b?.type === 'tool_use');

/**
 * Make a history replayable: it must end with an assistant message that has no tool_use blocks.
 * Only the tail is touched:
 *  - trailing empty assistant messages and a trailing assistant message with unanswered tool_use
 *    blocks are removed;
 *  - if the history then ends with a user message (a tool_result after the round cap, a reminder,
 *    or the user's own request after an error) a short synthetic assistant note is appended, so the
 *    completed part of the turn (the user's request, the tool calls and their results) is kept.
 */
export function sanitizeHistory<T extends Msg>(messages: T[], note = INCOMPLETE_TURN_NOTE): T[] {
  const out = [...messages];
  while (out.length > 0 && (isEmptyAssistant(out[out.length - 1]) || hasToolUse(out[out.length - 1]))) out.pop();
  if (out.length > 0 && out[out.length - 1].role !== 'assistant') {
    out.push({ role: 'assistant', content: [{ type: 'text', text: note }] } as unknown as T);
  }
  return out;
}

// ---- recap ------------------------------------------------------------------------------------------

/** ~2k tokens (≈ 4 characters per token). */
export const RECAP_MAX_CHARS = 8000;
export const RECAP_HEADER = 'CONVERSATION RECAP';
const MAX_REQUEST_CHARS = 400;
const MAX_REPLY_CHARS = 600;
const MAX_EDIT_CHARS = 160;
const MAX_EDITS = 12;

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n')
      : '';

type Turn = { request: string; reply: string };

/**
 * Where each turn of a stored history starts, with the user's request as typed (`at` indexes the
 * composed user message in the history). Kept next to the messages so the recap never has to parse a
 * request back out of the composed message (a request may contain anything, "REQUEST:" included).
 */
export interface TurnStart { at: number; text: string }

/**
 * A stored model conversation: the messages replayed verbatim, where its turns start, and whether its
 * last turn was stopped without that being visible in it (the next request then says so first).
 */
export interface StoredHistory<T extends Msg = Msg> { messages: T[]; requests: TurnStart[]; abortedTail?: boolean }

/** The user's requests and the assistant's final text of each turn. */
function turnsOf(messages: Msg[], requests: TurnStart[]): { earlier: string | null; turns: Turn[] } {
  const first = messages[0];
  const earlier = first?.role === 'user' && typeof first.content === 'string' && first.content.startsWith(RECAP_HEADER) ? first.content : null;
  const starts = new Map(requests.map((r) => [r.at, r.text]));
  const turns: Turn[] = [];
  messages.forEach((m, i) => {
    const request = starts.get(i);
    if (request !== undefined) turns.push({ request, reply: '' });
    else if (m.role === 'assistant' && turns.length > 0) {
      const text = textOf(m.content).trim();
      if (text) turns[turns.length - 1].reply = text; // the last text of the turn is its final reply
    }
  });
  return { earlier, turns };
}

/**
 * A compact, plain-text recap of a conversation (at most maxChars): the user's requests and the
 * assistant's final replies (newest kept first when space runs out), the AI edits the user accepted,
 * and a shortened copy of any recap the conversation itself started from.
 */
export function buildRecap(messages: Msg[], acceptedEdits: string[], requests: TurnStart[], maxChars = RECAP_MAX_CHARS): string {
  const { earlier, turns } = turnsOf(messages, requests);
  const head = `${RECAP_HEADER} (the earlier conversation grew too long to replay, so this new conversation starts from this summary of it; the CURRENT CODE in the next message is authoritative):`;
  const edits = acceptedEdits.slice(-MAX_EDITS).map((e) => `- ${clip(e, MAX_EDIT_CHARS)}`);
  const editsBlock = edits.length ? `\n\nAI edits the user accepted (oldest first${acceptedEdits.length > MAX_EDITS ? `, last ${MAX_EDITS} of ${acceptedEdits.length}` : ''}):\n${edits.join('\n')}` : '';
  const lines = turns.map((t, i) => `${i + 1}. User asked: ${clip(t.request, MAX_REQUEST_CHARS)}\n   You replied: ${t.reply ? clip(t.reply, MAX_REPLY_CHARS) : '(no final reply)'}`);
  let budget = maxChars - head.length - editsBlock.length - 64;
  const kept: string[] = [];
  for (let i = lines.length - 1; i >= 0 && budget - lines[i].length - 1 >= 0; i--) {
    kept.unshift(lines[i]);
    budget -= lines[i].length + 1;
  }
  const omitted = lines.length - kept.length;
  let before = '';
  if (earlier && budget > 200) {
    const body = earlier.slice(earlier.indexOf('\n') + 1);
    before = `\nBefore that: ${clip(body, Math.min(budget - 20, 1500))}`;
  }
  const turnsBlock = kept.length ? `\n\nEarlier requests and your final replies (oldest first${omitted ? `; ${omitted} older turns omitted` : ''}):\n${kept.join('\n')}` : '';
  return `${head}${before}${turnsBlock}${editsBlock}`.slice(0, maxChars);
}

/**
 * The history to store after a chat turn:
 *  - its tail is made replayable (an aborted turn keeps its completed tool rounds, closed with a note);
 *  - past the cap it becomes a NEW conversation whose first user message is a recap of the old one
 *    (the next request is appended as a second user message, which the API merges into one turn).
 */
export async function nextHistory<T extends Msg>(
  messages: T[],
  opts: { requests: TurnStart[]; aborted?: boolean; acceptedEdits?: () => Promise<string[]>; max?: number },
): Promise<StoredHistory<T>> {
  const closed = sanitizeHistory(messages, opts.aborted ? ABORTED_TURN_NOTE : INCOMPLETE_TURN_NOTE);
  // stopped after the final text was stored: sanitizeHistory had nothing to close, so mark it here
  const last = closed[closed.length - 1];
  const noted = last !== undefined && textOf(last.content) === ABORTED_TURN_NOTE;
  const abortedTail = Boolean(opts.aborted) && !noted;
  // only the tail is ever touched, so turn starts inside the history keep their indexes
  const requests = opts.requests.filter((r) => r.at < closed.length);
  if (closed.length <= (opts.max ?? MAX_HISTORY_MESSAGES)) return { messages: closed, requests, abortedTail };
  const edits = await (opts.acceptedEdits?.() ?? Promise.resolve([])).catch(() => []);
  return { messages: [{ role: 'user', content: buildRecap(closed, edits, requests) } as unknown as T], requests: [], abortedTail };
}
