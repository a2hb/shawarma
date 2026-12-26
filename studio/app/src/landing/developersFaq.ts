// /developers' questions (shown in full on the page, and FAQPage data in its head: seo/routes.ts). Plain data.
import { PLAN_NOTE } from '../developer/setup';
import type { Lang } from '@shawarma/shared';
import { byLang } from '../i18n/content';
import type { Faq } from './faq';
import { CREDITS, OWN_IT } from './made/types';
import { DEVELOPERS_FAQ_AR } from './developersFaq.ar';

/** The page's questions. */
export const DEVELOPERS_FAQ: readonly Faq[] = [
  { q: 'What is a music MCP server?', a: 'MCP is the way AI agents such as Claude, ChatGPT, Codex and Cursor use outside tools. A music MCP server gives your agent tools for music. Add Shawarma once and your agent can make tracks, change them and download audio when you ask.' },
  { q: 'Is there an MCP server for audio files?', a: 'Yes. Shawarma’s export_audio tool turns a track into an MP3 or WAV file and gives your agent a download link. Free has 3 MP3s a month; WAV comes with Pro.' },
  { q: 'Can my agent look before I sign in?', a: 'Yes. Without an account it can connect, see every tool, read the guide, search the sounds and check music code. Saving, sharing and downloading need a sign-in, and a free account is enough to save and share.' },
  { q: 'Do I need Pro?', a: `No. On Free, ${PLAN_NOTE.free.replace(/^Y/, 'y')} With Pro, Shawarma composes from your words and your agent can download every track as MP3 or WAV.` },
  { q: 'Does it use my agent’s tokens or my Shawarma chat use?', a: 'When Shawarma composes, it counts toward your monthly chat use, the same as the chat in the app. When your agent writes the music code itself, your agent does the thinking and Shawarma uses none of it.' },
  { q: 'Can my agent change a track it made earlier?', a: 'Yes. Every track keeps its versions. Ask for busier drums or a longer ending and only that part changes; ask to go back and the earlier version returns.' },
  { q: 'Is my API key safe?', a: 'Shawarma keeps only a fingerprint of each key and shows the key once. Each key has its own limits, and you can revoke it at any time. No key can change billing or delete your account.' },
  { q: 'Who owns the tracks?', a: `${OWN_IT} ${CREDITS}` },
];


/** /developers' questions in a language (the Arabic list is developersFaq.ar.ts, in the same order). */
export const developersFaqFor = (lang: Lang): readonly Faq[] => byLang({ en: DEVELOPERS_FAQ, ar: DEVELOPERS_FAQ_AR }, lang);
