// Arabic entries not translated yet: u('English text') keeps the English words (so the answer still works) and
// marks them, so i18n.test.ts can list what is missing. Phase 3 replaces every u(…) with Arabic.
import type { Message } from '@shawarma/shared';

const marked = new Set<string>();
export function u<M extends Message>(english: M): M {
  marked.add(JSON.stringify(english));
  return english;
}
export const isUntranslated = (m: Message) => marked.has(JSON.stringify(m));
