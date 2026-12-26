// Words with markup in them: a message may hold `<tag>…</tag>` pairs (no nesting) and `{name}` placeholders.
//   en: 'link.terms': 'By signing in you agree to the <terms>Terms</terms>, {name}.'
//   rich('link.terms', { terms: (c) => <a href={href('/terms')}>{c}</a>, name: <b>Sam</b> })
// Tags not given in `parts` render their inner text only; placeholders take strings, numbers or elements.
import { Fragment, type ReactNode } from 'react';
import { t, type MessageKey } from './index';

type Part = ReactNode | ((chunk: ReactNode) => ReactNode);

/** Split a filled message into React nodes. Exported for tests. */
export function richText(text: string, parts: Readonly<Record<string, Part>> = {}): ReactNode {
  const out: ReactNode[] = [];
  const re = /<(\w+)>(.*?)<\/\1>|\{(\w+)\}/gs;
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const fn = parts[m[1]];
      const inner = richText(m[2], parts);
      out.push(<Fragment key={i++}>{typeof fn === 'function' ? fn(inner) : inner}</Fragment>);
    } else {
      const v = parts[m[3]];
      out.push(v === undefined ? m[0] : <Fragment key={i++}>{typeof v === 'function' ? v(m[3]) : v}</Fragment>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.length === 1 ? out[0] : <>{out}</>;
}

/**
 * A message with links, emphasis or elements in it. String and number values in `parts` are filled in first (so
 * plurals and number formatting work); element and function values are placed as React nodes.
 */
export function rich(key: MessageKey, parts: Readonly<Record<string, Part>> = {}): ReactNode {
  const plain: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(parts)) if (typeof v === 'string' || typeof v === 'number') plain[k] = v;
  // placeholders with element values survive format() as {name}, then become nodes here
  return richText(t(key, plain), parts);
}
