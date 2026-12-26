// The embed player's code: what the Share box copies and the oEmbed answer gives, one place for both. /embed/<id> is
// a small page of its own (server shares/embed.ts) that any site may put in an iframe.

/** The embed's two sizes: the player (cover, waveform, "Make your own") and a small bar. */
export type EmbedSize = 'player' | 'small';
/** The iframe's height for each size, in CSS pixels. */
export const EMBED_HEIGHT: Record<EmbedSize, number> = { player: 152, small: 80 };

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The embed's address: `base` (https://shawarma.example), the share id, its size, and Arabic words (`ar`). */
export function embedUrl(base: string, id: string, o: { size?: EmbedSize; lang?: 'en' | 'ar' } = {}): string {
  const root = base.replace(/\/+$/, '');
  return `${root}${o.lang === 'ar' ? '/ar' : ''}/embed/${id}${o.size === 'small' ? '?size=small' : ''}`;
}

/** The player alone: one iframe, full width, loaded when it is near the screen (oEmbed answers this; a site fits the frame to it). */
export function embedFrame(base: string, id: string, name: string, o: { size?: EmbedSize; lang?: 'en' | 'ar' } = {}): string {
  const h = EMBED_HEIGHT[o.size ?? 'player'];
  return `<iframe src="${attr(embedUrl(base, id, o))}" title="${attr(name)}" width="100%" height="${h}" loading="lazy" style="border:0"></iframe>`;
}

/**
 * The HTML to paste into a site: the player, and one plain line under it with a link to the track's page. The person may
 * delete the line. `nofollow`: a link in code we hand out is not a vote (Google's rule for widget links).
 */
export function embedSnippet(base: string, id: string, name: string, o: { size?: EmbedSize; lang?: 'en' | 'ar' } = {}): string {
  const ar = o.lang === 'ar';
  const page = `${base.replace(/\/+$/, '')}${ar ? '/ar' : ''}/s/${id}?utm_source=embed`;
  return `${embedFrame(base, id, name, o)}\n<p${ar ? ' dir="rtl"' : ''}><a href="${attr(page)}" rel="nofollow">${attr(ar ? `${name}، من شاورما` : `${name}, made with Shawarma`)}</a></p>`;
}

/**
 * The export credit: saved in every download's tags and offered to paste under a video. Same in both languages: it
 * is the file's own words.
 */
export const CREDIT_LINE = 'Music: made with shawarma.example';
