// The daily track as a feed: RSS 2.0 at /daily/feed.xml and /ar/daily/feed.xml, JSON Feed 1.1 at /daily/feed.json
// and /ar/daily/feed.json, the last 30 public tracks each. An item: the title, one line, the page's link (with
// utm_source=feed), an id that never changes, and the MP3 once it is made (feeds/audio.ts) with its true length. The
// feed says that an AI writes the tracks. Only what the daily pages show already.
import { localePath, type Lang } from '@shawarma/shared';
import { t } from '../i18n';

export const FEED_ITEMS = 30;

export interface FeedTrack {
  id: string;
  day: string;
  title: Record<Lang, string>;
  request: Record<Lang, string>;
  /** The MP3, once it is made. */
  audio: { bytes: number } | null;
}

const xml = (s: string) => s
  // characters XML 1.0 does not allow at all
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

export const feedPath = (lang: Lang, kind: 'xml' | 'json') => localePath(lang, `/daily/feed.${kind}`);
export const feedAudioPath = (day: string) => `/daily/audio/${day}.mp3`;

const itemOf = (x: FeedTrack, base: string, lang: Lang) => ({
  id: `shawarma-daily-${x.id}`,
  title: x.title[lang],
  link: `${base}${localePath(lang, `/daily/${x.day}`)}?utm_source=feed`,
  line: t(lang, 'feed.item', { request: x.request[lang] }),
  date: new Date(`${x.day}T00:00:00Z`),
  audio: x.audio ? { url: `${base}${feedAudioPath(x.day)}`, bytes: x.audio.bytes } : null,
});

export function rssFeed(tracks: readonly FeedTrack[], base: string, lang: Lang): string {
  const self = `${base}${feedPath(lang, 'xml')}`;
  const items = tracks.map((x) => itemOf(x, base, lang)).map((i) => [
    '    <item>',
    `      <title>${xml(i.title)}</title>`,
    `      <link>${xml(i.link)}</link>`,
    `      <guid isPermaLink="false">${xml(i.id)}</guid>`,
    `      <pubDate>${i.date.toUTCString()}</pubDate>`,
    `      <description>${xml(i.line)}</description>`,
    ...(i.audio ? [`      <enclosure url="${xml(i.audio.url)}" length="${i.audio.bytes}" type="audio/mpeg"/>`] : []),
    '    </item>',
  ].join('\n'));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${xml(t(lang, 'feed.title'))}</title>`,
    `    <link>${xml(`${base}${localePath(lang, '/daily')}?utm_source=feed`)}</link>`,
    `    <description>${xml(t(lang, 'feed.about'))}</description>`,
    `    <language>${lang}</language>`,
    ...(tracks[0] ? [`    <pubDate>${new Date(`${tracks[0].day}T00:00:00Z`).toUTCString()}</pubDate>`] : []),
    `    <atom:link href="${xml(self)}" rel="self" type="application/rss+xml"/>`,
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

export function jsonFeed(tracks: readonly FeedTrack[], base: string, lang: Lang): string {
  return `${JSON.stringify({
    version: 'https://jsonfeed.org/version/1.1',
    title: t(lang, 'feed.title'),
    home_page_url: `${base}${localePath(lang, '/daily')}`,
    feed_url: `${base}${feedPath(lang, 'json')}`,
    description: t(lang, 'feed.about'),
    language: lang,
    items: tracks.map((x) => itemOf(x, base, lang)).map((i) => ({
      id: i.id, url: i.link, title: i.title, content_text: i.line, date_published: i.date.toISOString(),
      ...(i.audio ? { attachments: [{ url: i.audio.url, mime_type: 'audio/mpeg', size_in_bytes: i.audio.bytes }] } : {}),
    })),
  }, null, 2)}\n`;
}

/** The page head's lines that say where the feeds are (the daily pages and the library's; no feed for a page that is a 404). */
export const feedLinks = (base: string, lang: Lang): string[] => [
  `<link rel="alternate" type="application/rss+xml" title="${xml(t(lang, 'feed.title'))}" href="${xml(`${base}${feedPath(lang, 'xml')}`)}">`,
  `<link rel="alternate" type="application/feed+json" title="${xml(t(lang, 'feed.title'))}" href="${xml(`${base}${feedPath(lang, 'json')}`)}">`,
];
