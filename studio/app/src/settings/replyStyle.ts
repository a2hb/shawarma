/** Settings > Replies: how Shawarma writes in the chat. Kept in this browser; sent with each message. */
export type ReplyStyle = 'explain' | 'short';
const KEY = 'shawarma.replyStyle';

export function getReplyStyle(): ReplyStyle {
  try { return localStorage.getItem(KEY) === 'short' ? 'short' : 'explain'; } catch { return 'explain'; }
}

export function setReplyStyle(s: ReplyStyle) {
  try { localStorage.setItem(KEY, s); } catch { /* private mode: this visit only */ }
}
