// Keeps ar/*.ts in step with en/*.ts (scripts/i18n-sync.mjs runs it): every English key gets an Arabic entry, a new
// or changed one as u('English') (untranslated.ts) until it is translated; keys gone from English are dropped.
// Translated entries are kept as they are.
import type { Message } from '@shawarma/shared';
import { isUntranslated } from './untranslated';

const q = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
const lit = (m: Message): string => typeof m === 'string' ? q(m) : `{ ${Object.entries(m).map(([k, v]) => `${k}: ${q(v as string)}`).join(', ')} }`;

/** The source of ar/<ns>.ts for one namespace. */
export function arSource(ns: string, en: Record<string, Message>, ar: Record<string, Message> | undefined): string {
  const lines = Object.entries(en).map(([key, value]) => {
    const old = ar?.[key];
    // a translation is kept; an untranslated copy follows the English
    const keep = old !== undefined && !isUntranslated(old);
    return `  ${q(key)}: ${keep ? lit(old) : `u(${lit(value)})`},`;
  });
  return [
    `// Arabic words: ${ns} (same keys as ../en/${ns}.ts). u(…) marks an entry not translated yet (../untranslated.ts).`,
    `// scripts/i18n-sync.mjs adds new English keys here and drops removed ones.`,
    `import type { Messages } from '../index';`,
    `import { u } from '../untranslated';`,
    ``,
    `export const ${ns} = {`,
    ...lines,
    `} satisfies Partial<Messages>;`,
    ``,
  ].join('\n');
}
