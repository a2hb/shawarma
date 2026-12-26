// A guide's words in one language (landing/learn/content/*.en.tsx, and *.ar.tsx next to them): the page component
// picks one with byLang (i18n/content.ts) and draws it in LearnPage. Code blocks name their snippet (snippets.ts),
// so the code is the same in every language; only the prose around it is per language.
import type { ReactNode } from 'react';

export interface GuideText {
  /** The h1. */
  title: string;
  /** A function, so links (href) are made while rendering, in the page's language. */
  lede: () => ReactNode;
  /** Everything between the lede and the "Try it" block. */
  Body: () => ReactNode;
}
