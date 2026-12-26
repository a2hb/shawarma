// A code block's lines (learn/Code.tsx): each in its own span, so a line that wraps on a phone is still seen as one
// line; the text itself stays the code as it is written (listen.ts lights notes by their place in it).
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { Code } from './Code';
import { SNIPPETS } from './snippets';

const textOf = (html: string) => html.replace(/^[\s\S]*?<code>/, '').replace(/<\/code>[\s\S]*$/, '').replace(/<[^>]+>/g, '')
  .replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

test('every snippet keeps its exact text, one span per line', () => {
  for (const [id, code] of Object.entries(SNIPPETS)) {
    const html = renderToStaticMarkup(<Code code={code} open={false} />);
    expect(textOf(html), id).toBe(code);
    expect(html.match(/class="ld-c-line"/g)?.length, id).toBe(code.split(/(?<=\n)/).length);
  }
});

test('the spaces that line up a comment are apart from the code, all but one', () => {
  const html = renderToStaticMarkup(<Code code={'  [4, drums],      // intro\n  [8, a], // b\n'} open={false} />);
  expect(html).toContain('<span class="ld-c-gap">     </span><span class="ld-c-com">// intro</span>');
  expect(html.match(/ld-c-gap/g)).toHaveLength(1);
});
