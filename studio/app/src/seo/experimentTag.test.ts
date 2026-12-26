// The built pages get public/x.js inline, or not at all while it runs no experiment (audit F10).
import fs from 'node:fs';
import { expect, test } from 'vitest';
import { withExperiment, X_TAG } from './experimentTag';

const source = fs.readFileSync(new URL('../../public/x.js', import.meta.url), 'utf8');
const page = `<head>\n    <script src="/theme.js"></script>\n    ${X_TAG}\n    <script defer src="/vitals.js"></script>\n</head>`;

test('no experiment (the shipped file): the tag is gone, nothing else changes', () => {
  expect(source).toContain('var EXPERIMENT = null;');
  expect(withExperiment(page, source)).toBe('<head>\n    <script src="/theme.js"></script>\n    <script defer src="/vitals.js"></script>\n</head>');
});

test('an experiment: its code is inline where the tag was, still before the page draws', () => {
  const running = source.replace('var EXPERIMENT = null;', "var EXPERIMENT = { id: 'hero-1' };");
  const out = withExperiment(page, running);
  expect(out).not.toContain('src="/x.js"');
  expect(out).toMatch(/<script>\(function \(\) \{[\s\S]*hero-1[\s\S]*\}\)\(\);<\/script>/);
  expect(out.indexOf('hero-1')).toBeLessThan(out.indexOf('/vitals.js'));
});

test('both page templates carry the tag the build replaces', () => {
  for (const file of ['../../index.html', '../../site/index.html']) expect(fs.readFileSync(new URL(file, import.meta.url), 'utf8')).toContain(X_TAG);
});
