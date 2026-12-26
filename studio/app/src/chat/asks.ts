// The chat column's ONE order, and ONE rule for the cards that ask the person to decide something. Pure, unit-tested
// (asks.test.ts); ChatPanel and App draw by it, and e2e-hosted/chatOrder.spec.ts holds them to it on a phone.
//
// THE ORDER, top to bottom (CHAT_ORDER):
//   banners      the app's own banners, above the chat: a named test's banner (its name, end date and price), the
//                billing notes, a draft on offer. They say something and ask nothing: they are never counted below.
//   messages     the chat itself, oldest first. The welcome-back block takes this place when it shows; this week's
//                idea chip lives only on it (and on the question screen).
//   share        "Share this track", one quiet line directly under the change that was just kept.
//   friend       the friend's line and card ("A friend changed your track and sent it back"), after the last message.
//   week-note    "Next idea on Monday…", the last line of this week's track.
//   ideas        a phone's change ideas, the first thing docked on the box.
//   dock         a phone's play bar. The ONE review bar of a kept change takes its place (Play stays at its start);
//                a friend's Before / Theirs bar takes it only while no change is in review.
//   ask          the named test's ask card ("Keep Pro" / "Go back to Free"), over the box.
//   limit        the weekly limit card (or a plan limit's), over the box.
//   app the install card ("Keep Shawarma on your Home Screen") or the one ask for messages (push/rules.ts says
//     when), over the box.
//   box          the text box, then the free-changes counter under it. Always the last thing, always in view.
//
// THE RULE: never two cards that ask for a decision at once. When more than one could show, one shows:
//   friend's version  >  limit card  >  test ask card  >  offered version  >  share line  >  ask for messages  >  install card
//                                                                                                   (ASK_ORDER, chatAsk)
// . A friend's version is first: "Keep theirs" costs no free change, so it must work at the weekly limit. The
// offered version is the day-3 come-back mail's "Keep this version" card. The ones that lost wait: they show when
// the winner is gone (answered, put off with "Later", or no longer true). A friend's version or an offered version
// that waits keeps one quiet line in the chat, so the person still knows it is there. With the limit card waiting,
// the text box stays switched off and its counter says why. The review bar is not one of the four: it is the kept
// change's own bar (Undo, Before), not a second question. They ask for nothing urgent, so they wait for a quiet
// chat: after a kept change, once the share line has had its turn.

/** A card that asks for a decision, strongest first. */
export const ASK_ORDER = ['friend', 'limit', 'test', 'offer', 'share', 'push', 'install'] as const;
export type Ask = typeof ASK_ORDER[number];

/** The chat column, top to bottom (the e2e spec reads the screen against this). */
export const CHAT_ORDER = ['banners', 'messages', 'share', 'friend', 'week-note', 'ideas', 'dock', 'ask', 'limit', 'app', 'box'] as const;

/**
 * Which of the asking cards shows now; null: none has anything to ask.
 *  - `friend`: a friend's version of the open track waits for an answer, and was not put off with "Later".
 *  - `limit`: the account's chat is at a plan limit (Free's week of free changes is used, or any other limit).
 *  - `test`: a named test's ask is due (the end day and 3 days after), not answered, not put off with "Later".
 *  - `offer`: a version the product made (the day-3 mail's) waits in this chat for "Keep this version" or "No thanks".
 *  - `share`: a change was just kept in this visit, and no reply runs.
 *  - `push`: the one ask for messages is due on this device (push/rules.ts).
 *  - `install`: the install card is due on this device (push/rules.ts): the weakest of all.
 */
export function chatAsk(on: Partial<Record<Ask, boolean>>): Ask | null {
  return ASK_ORDER.find((a) => on[a]) ?? null;
}
