// The Made-for, tool and compare pages keep their track's code behind a closed "See the code": people who came for
// music don't meet a block of code, and search and the curious still have it in the page.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { MadePage } from './MadePage';
import { madePagesFor } from './pages';

const pages = madePagesFor('en');

describe('the code is closed until asked for', () => {
  test('every kind of page is here', () => {
    expect(pages.some((p) => p.path.startsWith('/make/'))).toBe(true);
    expect(pages.some((p) => p.path.startsWith('/tools/'))).toBe(true);
    expect(pages.some((p) => p.path.endsWith('-alternative'))).toBe(true);
  });
  test.each(pages.map((p) => [p.path, p] as const))('%s', (_path, page) => {
    const html = renderToStaticMarkup(<MadePage page={page} />);
    const closed = html.match(/<details class="uc-code">[\s\S]*?<\/details>/)?.[0] ?? '';
    expect(closed).toContain('See the code of');
    expect(closed).toContain('<pre');
    // the only other code on a page is what a guide asks you to paste into your own tool
    expect(html.replace(closed, '').replace(/<pre class="ld-code mf-lines"[\s\S]*?<\/pre>/g, '')).not.toContain('<pre');
  });
});
