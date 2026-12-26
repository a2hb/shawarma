// What the guides' live editor says when the visitor's code does not run (LiveEditor.tsx): plain words, never nothing.
import { t } from '../../i18n';
import { runtimeSentences } from '../../runtime/content/words';
import { RuntimeError } from '../../runtime/errors';
import { playErrorText } from '../../songs/pageError';

export interface Trouble { text: string; details?: string }
/** What is said when the code does not run: the engine's own sentences for people, else plain words and the details. */
export function troubleOf(e: unknown): Trouble {
  const message = e instanceof Error ? e.message : '';   // raw-ok: compared with the engine's own sentences, or shown as the details after plain words
  if (!(e instanceof RuntimeError) || runtimeSentences().includes(message)) return { text: playErrorText(e) };
  // with a line, the editor has the details at that line (editor/diagnostics.ts)
  return e.line ? { text: t('learn.live.wrongLine', { line: e.line }) } : { text: t('learn.live.wrong'), details: message };   // raw-ok: the details of the visitor's own code, after plain words
}
/** The sound name in the engine's "sound x not found" line, or null. */
export const missingSound = (log: string): string | null => /\bsound (\S+) not found/.exec(log)?.[1] ?? null;
