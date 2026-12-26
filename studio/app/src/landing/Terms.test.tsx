import { expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Terms } from './Terms';

test('the terms name no country or city (no infra details on public pages)', () => {
  const html = renderToStaticMarkup(<Terms />);
  expect(html).toContain('<h2>Law</h2>');
  expect(html).not.toMatch(/saudi|kingdom|riyadh|ksa/i);
});

test('sound credits: the ney recording (CC BY 4.0) is credited, with a link to its source and a note that it was changed', () => {
  const html = renderToStaticMarkup(<Terms />);
  expect(html).toContain('https://freesound.org/people/ajaysm/sounds/194637/');
  expect(html).toMatch(/Ney notes, from .*Scale of Huzzam Makam.* \(trimmed, retuned and faded by Shawarma\)<\/a> by ajaysm \(Freesound\), <a [^>]*>CC BY 4.0/);
  expect(html).not.toContain('Shawarma uses them unchanged:');
});
