import type { ReactNode } from 'react';

/** **bold** inside a line. */
function inline(text: string, key: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*)/).map((part, i) => {
    const bold = /^\*\*([^*\n]+)\*\*$/.exec(part);
    return bold ? <strong key={`${key}-${i}`}>{bold[1]}</strong> : part;
  });
}

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*\d{1,2}[.)]\s+(.*)$/;

/**
 * The assistant's words as the chat shows them: plain text (the chat keeps line breaks), with the little markdown it
 * writes made readable instead of shown raw: **bold** becomes bold, a leading "#" heading marker is dropped, and
 * lines starting "- " (or "1. ") become a list.
 */
export function replyText(text: string): ReactNode[] {
  // the same words give the same nodes: the chat re-renders on each key in the change box, and nodes it saw before are
  // skipped
  const kept = made.get(text);
  if (kept) return kept;
  const out = parse(text);
  if (made.size >= KEEP) made.delete(made.keys().next().value!);
  made.set(text, out);
  return out;
}

const KEEP = 2000;
const made = new Map<string, ReactNode[]>();

function parse(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const lines = text.replace(/^#{1,6}\s+/gm, '').split('\n');
  let plain: string[] = [];
  const flushPlain = () => {
    if (!plain.length) return;
    out.push(...inline(plain.join('\n'), `p${out.length}`));
    plain = [];
  };
  for (let i = 0; i < lines.length;) {
    const kind = BULLET.test(lines[i]) ? 'ul' : NUMBERED.test(lines[i]) ? 'ol' : null;
    if (!kind) { plain.push(lines[i]); i++; continue; }
    const re = kind === 'ul' ? BULLET : NUMBERED;
    const items: string[] = [];
    while (i < lines.length && re.test(lines[i])) { items.push(re.exec(lines[i])![1]); i++; }
    // the line break before a list is the list's own edge
    if (plain.length && plain[plain.length - 1] === '') plain.pop();
    flushPlain();
    const List = kind;
    const key = `l${out.length}`;
    out.push(<List key={key} className="reply-list">{items.map((it, j) => <li key={j}>{inline(it, `${key}-${j}`)}</li>)}</List>);
    if (i < lines.length && lines[i] === '') i++;   // and the one after it
  }
  flushPlain();
  return out;
}
