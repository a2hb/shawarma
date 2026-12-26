// The Learn pages' examples a visitor may change by asking (ChangeExample.tsx): key -> its code and its name in both
// languages. scripts/prerender.mjs writes the list into the build (dist/try-examples.json) and the server changes only
// what is on it (server demo/exampleChange.ts): the page sends a key, never code.
import { LANGS, type Lang } from '@shawarma/shared';
import { tIn } from '../../i18n';
import { TEMPLATES, templatesFor } from '../../projects/templates';
import { exampleKey } from './audio';
import { SNIPPETS } from './snippets';

export type TryExamples = Record<string, { code: string; name: Record<Lang, string> }>;

const inLangs = (name: (lang: Lang) => string) => Object.fromEntries(LANGS.map((l) => [l, name(l)])) as Record<Lang, string>;

/** Whether the example `key` has a "Change this beat by asking" box. */
export const canChangeExample = (key: string): boolean =>
  Object.hasOwn(SNIPPETS, key) || TEMPLATES.some((x) => exampleKey(x.id) === key);

export function tryExamples(): TryExamples {
  return {
    ...Object.fromEntries(Object.entries(SNIPPETS).map(([key, code]) => [key, { code, name: inLangs((l) => tIn(l, 'learn.change.guideBeat')) }])),
    ...Object.fromEntries(TEMPLATES.map((x) => [exampleKey(x.id), { code: x.code.trimEnd(), name: inLangs((l) => templatesFor(l).find((y) => y.id === x.id)!.name) }])),
  };
}
