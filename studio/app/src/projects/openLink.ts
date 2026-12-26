// "Open in Shawarma" on the public guides: /open?example=<template id> or /open?snippet=<snippet id>
// opens the app with that code as a new project. Only ids are passed, never code: the song comes from the
// app's own copy of the examples and snippets, so a link cannot put anything else into someone's account.
// /open?guide=1 takes the code the visitor typed in a guide's live editor from this browser's own storage
// (landing/learn/guideCode.ts): the address says only that there is some.
// Two links bring code from elsewhere: ?share (a remix, the maker's choice) and ?try (a track a signed-out
// visitor's request made, which anyone can link to). A ?try track plays at once only when this browser made it
// (triedPlaysOnOpen); anyone else's waits for Play. Either way it runs in a runtime document of its own
// (runtime/client.ts forSong), never next to the account's other tracks.
// Signed out, Root sends /open through sign-in and back (the return path is checked by the server).
import { SNIPPETS } from '../landing/learn/snippets';
import { MADE_SONGS } from '../landing/made/pages';
import { readyName } from '../table/doc';
import { readyTable } from '../table/ready';
import { arabicSet, setCode } from './sets';
import { TEMPLATES } from './templates';
import { appPath, href, lang, t } from '../i18n';
import { noteSomeoneAsk } from '../someone/someone';
import { noteStartCard } from './askCards';

export const OPEN_PATH = '/open';

export const openExampleHref = (templateId: string) => `${OPEN_PATH}?example=${encodeURIComponent(templateId)}`;
export const openSnippetHref = (snippetId: string) => `${OPEN_PATH}?snippet=${encodeURIComponent(snippetId)}`;

export interface OpenRequest { name: string; code: string }
/** /open?share=<id>: a remix of a shared song (the server makes the copy, songs/api.ts remixSong). */
export interface OpenShare { share: string; /** A friend's version of it (`&v=<id>`, "Keep my version" on its page). */ version?: string }
/** /open?try=<id>: the song made before signing up (landing/tryBox.ts), kept into the new account. */
export interface OpenTry { try: string }
/** /open?song=<id>: one of this account's songs, from an agent's link (the agent API's app_url). */
export interface OpenSong { song: string; /** A version of it to play as a preview (a come-back mail's new version: its proposal id). */ version?: string }
/** /open?guide=1: the code typed in a guide's live editor, waiting in this browser (landing/learn/guideCode.ts). The address holds no code. */
export interface OpenGuide { guide: true }
export type OpenAsk = OpenRequest | OpenShare | OpenTry | OpenSong | OpenGuide;

const ID = /^[a-z0-9-]{1,40}$/;

/** A remix, a song made before signing up, or an account's song asked for by an /open address, or null. */
export function openSpecial(pathname: string, search: string): OpenShare | OpenTry | OpenSong | OpenGuide | null {
  if (pathname !== OPEN_PATH) return null;
  const q = new URLSearchParams(search);
  const share = q.get('share');
  const version = q.get('v');
  if (share && ID.test(share)) return version && /^[a-z0-9]{12}$/.test(version) ? { share, version } : { share };
  const tried = q.get('try');
  if (tried && /^[a-z0-9]{10,16}$/.test(tried)) return { try: tried };
  if (q.get('guide') === '1') return { guide: true };
  // a project id is a slug of its name: letters and digits of any script, and dashes (server projects/store.ts)
  const song = q.get('song');
  if (song && song.length <= 64 && /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u.test(song)) {
    const version = q.get('version');
    return version && /^[A-Za-z0-9_-]{1,80}$/.test(version) ? { song, version } : { song };
  }
  return null;
}

/** The song an /open address asks for, or null (another page, or an id that is not ours). */
export function openRequest(pathname: string, search: string): OpenRequest | null {
  if (pathname !== OPEN_PATH) return null;
  const q = new URLSearchParams(search);
  const example = q.get('example');
  if (example) {
    const tpl = TEMPLATES.find((x) => x.id === example);
    if (tpl) return { name: tpl.name, code: tpl.code };
    // a ready game table (table/ready): "Make it yours" opens its scenes as a track
    const table = example.startsWith('table-') ? readyTable(example.slice('table-'.length)) : undefined;
    if (table) return { name: readyName(table.id), code: table.code };
    // an Arabic game set (projects/sets): its scenes are named in the page's language
    const set = arabicSet(example);
    if (set) return { name: set.name[lang()], code: setCode(set, lang()) };
    // a "Made for" page's song (landing/made)
    const m = MADE_SONGS.find((x) => x.id === example);
    return m ? { name: m.name, code: m.code } : null;
  }
  const snippet = q.get('snippet');
  if (snippet && Object.hasOwn(SNIPPETS, snippet)) return { name: t('studio.guideExample'), code: `${SNIPPETS[snippet as keyof typeof SNIPPETS]}\n` };
  return null;
}

/**
 * Whether the track of an /open?try=<id> link plays as soon as it opens: only when it is the track this browser made
 * before signing up (`waiting`, from GET /api/try). A link to anyone else's (or to one made on another device) opens
 * it without playing: the person presses Play.
 */
export function triedPlaysOnOpen(id: string, waiting: string | null): boolean {
  return waiting !== null && waiting === id;
}

let game = false;
/** `&for=game` on an /open address ("For games" on a shared page): the track opens on its game files. */
export const noteGameAsk = (search: string): void => { if (new URLSearchParams(search).get('for') === 'game') game = true; };
/** The ask, once. */
export const takeGameAsk = (): boolean => { const was = game; game = false; return was; };

let taken = false;
/** The page's /open request, once: the address goes back to / so a reload does not make another project. */
export function takeOpenRequest(): OpenAsk | null {
  if (taken) return null;
  taken = true;
  // /ar/open is the same link on an Arabic page
  const here = appPath();
  if (here !== OPEN_PATH) return null;
  const req = openSpecial(here, window.location.search) ?? openRequest(here, window.location.search);
  // /open?someone=1 ("Make one for someone" on a shared page): the question screen's "A track for someone" opens
  noteSomeoneAsk(window.location.search);
  noteGameAsk(window.location.search);
  // /open?start=board (the home page's "Make a board"): the question screen opens on that card
  noteStartCard(window.location.search);
  window.history.replaceState(null, '', href('/'));
  return req;
}
