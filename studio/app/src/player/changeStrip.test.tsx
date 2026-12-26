import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChangeStrip } from './ChangeStrip';
import type { LandedChange } from '../chat/ChatPanel';

const change = (previewing: LandedChange['previewing'] = null) => ({
  id: 'c1', summary: 'faster drums', previewing, busy: false, error: null, canTryAnother: true, fresh: true,
  before() {}, after() {}, stop() {}, undo: async () => {}, tryAnother: async () => {},
}) as unknown as LandedChange;
const head = (playing: boolean) => ({ playing, onPlay() {}, onPause() {}, more: null });
const words = (html: string) => /<span>(.*?)<\/span><\/button>/.exec(html)?.[1].replace(/<[^>]+>/g, '') ?? '';

// Tap to hear it" while the kept track was playing (the Pause icon beside it). The words follow what plays.
describe('the kept change\'s bar on a phone', () => {
  it('playing: says it plays, not "Tap to hear it"', () => {
    const w = words(renderToStaticMarkup(<ChangeStrip phone change={change()} head={head(true)} />));
    expect(w).toBe('Kept. Playing the new version');
  });
  it('stopped: "Tap to hear it"; the version before: says so', () => {
    expect(words(renderToStaticMarkup(<ChangeStrip phone change={change()} head={head(false)} />))).toBe('Kept. Tap to hear it');
    expect(words(renderToStaticMarkup(<ChangeStrip phone change={change('original')} head={head(true)} />))).toBe('Kept. Playing the version before');
  });
});
