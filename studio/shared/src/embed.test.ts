import { expect, test } from 'vitest';
import { EMBED_HEIGHT, embedFrame, embedSnippet, embedUrl } from './embed';

test('the embed code: one lazy iframe, full width, 152 tall (80 small), and one nofollow line under it', () => {
  expect(embedSnippet('https://shawarma.example/', 'k7m2qp', 'Cave Drip Loop')).toBe(
    '<iframe src="https://shawarma.example/embed/k7m2qp" title="Cave Drip Loop" width="100%" height="152" loading="lazy" style="border:0"></iframe>\n'
    + '<p><a href="https://shawarma.example/s/k7m2qp?utm_source=embed" rel="nofollow">Cave Drip Loop, made with Shawarma</a></p>',
  );
  expect(embedSnippet('https://shawarma.example', 'k7m2qp', 'A', { size: 'small' })).toContain('src="https://shawarma.example/embed/k7m2qp?size=small" title="A" width="100%" height="80"');
  expect(embedUrl('https://shawarma.example', 'k7m2qp', { lang: 'ar' })).toBe('https://shawarma.example/ar/embed/k7m2qp');
  expect(EMBED_HEIGHT).toEqual({ player: 152, small: 80 });
});

test('a name with quotes and tags is escaped in both places; Arabic words and page for an Arabic maker', () => {
  const s = embedSnippet('https://shawarma.example', 'k7m2qp', 'A "b" <c> & d');
  expect(s).toContain('title="A &quot;b&quot; &lt;c&gt; &amp; d"');
  expect(s).toContain('>A &quot;b&quot; &lt;c&gt; &amp; d, made with Shawarma</a>');
  expect(s.replace(/<\/?(iframe|p|a)\b[^<>]*>/g, '')).not.toMatch(/[<>"]/);
  const ar = embedSnippet('https://shawarma.example', 'k7m2qp', 'ليل', { lang: 'ar' });
  expect(ar).toContain('<p dir="rtl"><a href="https://shawarma.example/ar/s/k7m2qp?utm_source=embed" rel="nofollow">ليل، من شاورما</a></p>');
});

test('the player alone (oEmbed) has no line under it', () => {
  expect(embedFrame('https://shawarma.example', 'k7m2qp', 'A')).toMatch(/^<iframe [^<>]*><\/iframe>$/);
});
