// The ready tracks of the first screen (AskFirst): which templates it shows as cards, and the new project's name.
import { lang } from '../i18n';
import { BLANK_TEMPLATE, TEMPLATES, templatesFor } from './templates';

/** The cards; the simple beat is the chooser's "Start with a simple beat" button instead. */
export const STARTERS = TEMPLATES.filter((t) => t !== BLANK_TEMPLATE);
/** The same cards with their words in the page's language (and the simple beat's, for its line). */
export const startersFor = (l = lang()) => templatesFor(l).filter((t) => t.id !== BLANK_TEMPLATE.id);
export const blankFor = (l = lang()) => templatesFor(l).find((t) => t.id === BLANK_TEMPLATE.id) ?? BLANK_TEMPLATE;

/** The template's name, or "<name> 2", "<name> 3", … when a project already has it (case aside). */
export function starterName(base: string, taken: string[]): string {
  const names = new Set(taken.map((n) => n.trim().toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!names.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}
