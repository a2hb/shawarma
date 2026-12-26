// The cards of "What you can make" (landing/WhatYouCanMake.tsx): each page's world and the picture of the track it opens
// with, read from that track's own code, so a card always shows what the page plays.
import { trackPicture, type TrackPicture } from '../../songs/parts';
import { href, lang } from '../../i18n';
import { madePagesFor } from './pages';
import type { MadeFor, MadeSongRef } from './types';

/** For a page with no track of its own (the game table: a scene's parts come and go). */
const SCENE: TrackPicture = {
  lanes: [[true, true, true], [false, true, true], [true, false, true], [false, true, true]].map((plays) => ({ name: '', plays, mark: null })),
  sections: [0, 1, 2].map((start) => ({ label: '', start, cycles: 1 })), total: 3,
};

function pictureOf(page: MadeFor): TrackPicture {
  const refs: readonly MadeSongRef[] = [...page.songs, ...(page.more ?? []).flatMap((m) => m.songs)];
  const own = refs.flatMap((r) => ('own' in r ? [trackPicture(r.own.code)] : [])).find((p) => p.lanes.length > 1);
  return own ?? SCENE;
}

export function listCard(link: string): { theme: string; picture: TrackPicture } {
  const page = madePagesFor(lang()).find((p) => href(p.path) === link);
  return page ? { theme: page.theme, picture: pictureOf(page) } : { theme: 'table', picture: SCENE };
}
