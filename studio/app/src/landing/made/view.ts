// A page's song as its card shows it (made/MadePage.tsx): its words, its recording, where "Make it yours" goes.
import { openExampleHref, openSnippetHref } from '../../projects/openLink';
import { TEMPLATES } from '../../projects/templates';
import { SNIPPETS } from '../learn/snippets';
import type { MadeSong, MadeSongRef } from './types';

export const madeClipKey = (s: Pick<MadeSong, 'id' | 'clip'>) => s.clip ?? s.id;

/** What a page's song card needs: its words, its recording's key, and where "Make it yours" goes. */
export interface SongView { key: string; emoji: string; name: string; sound: string; ask?: string; clip: string; open: string; code: string }

export function songView(ref: MadeSongRef): SongView {
  if ('own' in ref) {
    const s = ref.own;
    return { key: s.id, emoji: s.emoji, name: s.name, sound: s.sound, ask: s.ask, clip: madeClipKey(s), open: openExampleHref(s.id), code: s.code };
  }
  if ('template' in ref) {
    // the clip key is learn/audio.ts exampleKey(id); /open?example= opens a starting track by its id
    const code = TEMPLATES.find((x) => x.id === ref.template)?.code;
    if (code === undefined) throw new Error(`no starting track "${ref.template}"`);
    return { key: ref.template, emoji: ref.emoji, name: ref.name, sound: ref.sound, clip: `example-${ref.template}`, open: openExampleHref(ref.template), code };
  }
  return { key: ref.snippet, emoji: ref.emoji, name: ref.name, sound: ref.sound, clip: ref.snippet, open: openSnippetHref(ref.snippet), code: SNIPPETS[ref.snippet] };
}
