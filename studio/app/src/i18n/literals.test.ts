import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { componentFiles, findLeaks } from './literals';

const src = path.resolve(__dirname, '..');

describe('no words written straight into components', () => {
  it('finds JSX text, read props and shown literals', () => {
    const leaks = findLeaks('x.tsx', `const A = () => <p title="Play it" className="x-y">Hello there<code>s("bd sd")</code>{on ? 'Stop now' : t('k')}{'MP3'}</p>;`);
    expect(leaks.map((l) => l.text).sort()).toEqual(['Hello there', 'Play it', 'Stop now']);
  });
  it('every component takes its words from the catalogue (admin is English only; content files are per language)', () => {
    const leaks = componentFiles(src).flatMap((f) => findLeaks(f)).map((l) => `${path.relative(src, l.file)}:${l.line} ${l.text}`);
    expect(leaks).toEqual([]);
  });
});
