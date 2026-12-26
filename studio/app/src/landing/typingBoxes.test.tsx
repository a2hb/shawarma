// The boxes where people type music requests: iPhone autocorrect must stay off. it turned our own placeholder word
// "darbuka" into a "Starbucks ×" bubble that lay over Make my track and took the tap. The chat box is one <textarea>
// on phone and laptop. Checked in its source, because ChatPanel needs the whole app to render.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { SongBox } from './SongBox';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test.each([['the empty home box', {}], ['a Made-for page box with its request typed in', { prefill: 'Gym beat with darbuka' }]])('%s has no autocorrect and no spell check', (_name, props) => {
  const box = /<textarea[^>]*>/.exec(renderToStaticMarkup(<SongBox {...props} />))?.[0] ?? '';
  expect(box).toContain('id="try-request"');
  expect(box).toContain('autoCorrect="off"');
  expect(box).toContain('spellCheck="false"');
});

test('the chat box has no autocorrect and no spell check', () => {
  const source = readFileSync(path.join(SRC, 'chat/ChatPanel.tsx'), 'utf8');
  const boxes = source.match(/<textarea\b[\s\S]*?\/>/g) ?? [];
  expect(boxes).toHaveLength(1);
  expect(boxes[0]).toContain('autoCorrect="off"');
  expect(boxes[0]).toContain('spellCheck={false}');
});
