// The message list follows new content (a streamed reply, a listening card, a proposal being written) only
// while the reader is at the bottom. Scrolling up lets go; scrolling back down, or sending, takes hold again.

/** What the list needs from its scrolling element (an HTMLElement, or a stand-in in tests). */
export interface Scroller { scrollTop: number; readonly scrollHeight: number; readonly clientHeight: number }

/** How far from the bottom still counts as at the bottom: rounding, and a small nudge of the wheel. */
export const STICK_SLACK_PX = 32;

export const atBottom = (el: Scroller) => el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_SLACK_PX;

export function followBottom() {
  let pinned = true;
  let lastTop = 0;
  return {
    get pinned() { return pinned; },
    /**
     * The list scrolled. Only a move up lets go: the scroll event of our own jump to the bottom can arrive
     * after more content (a decoding picture) has grown the list, and must not count as the reader leaving.
     */
    scrolled(el: Scroller) {
      pinned = atBottom(el) || (pinned && el.scrollTop >= lastTop);
      lastTop = el.scrollTop;
    },
    /** A new message sent or another chat opened: back to the newest. */
    pin() { pinned = true; },
    /** The content changed: keep the newest in view, unless the reader has scrolled away from it. */
    follow(el: Scroller) {
      if (!pinned) return;
      el.scrollTop = el.scrollHeight;
      lastTop = el.scrollTop;
    },
  };
}
