// The badge "Music made with Shawarma", for a game's page or its credits screen: four pictures (drawn once by
// studio/app/scripts/brand/badge.py into studio/app/public/brand) and the snippet that links to the site. It is the
// maker's choice: nothing asks for it, and it does not stand in for the credit line where that is needed.
export const BADGE_ALT = 'Music made with Shawarma';
export const BADGE_SIZE = { width: 228, height: 40 } as const;
export type BadgeTheme = 'light' | 'dark';
export const BADGE_THEMES: readonly BadgeTheme[] = ['light', 'dark'];
export const badgeFile = (theme: BadgeTheme, kind: 'svg' | 'png' = 'svg') => `music-made-with-shawarma-${theme}.${kind}`;
export const BADGE_FILES: readonly string[] = BADGE_THEMES.flatMap((t) => [badgeFile(t, 'svg'), badgeFile(t, 'png')]);

/** The HTML to paste. `src`: where the picture is (the site's own copy when nothing is said). `nofollow`: a link in code we hand out is not a vote. */
export function badgeSnippet(theme: BadgeTheme, base = 'https://shawarma.example', src = `${base}/brand/${badgeFile(theme)}`): string {
  return `<a href="${base}" rel="nofollow"><img src="${src}" alt="${BADGE_ALT}" width="${BADGE_SIZE.width}" height="${BADGE_SIZE.height}"></a>`;
}

/** badge/read-me.txt in the zip. */
export const badgeText = (base = 'https://shawarma.example') => [
  'The badge is your choice. Your game does not need it.',
  'It does not replace the credit line, when your plan asks for one (credits.txt and certificate.txt).',
  '',
  'Pictures: light and dark, as SVG and as PNG (twice the size, for sharp screens).',
  '',
  'For a web page or an itch.io page, light:',
  badgeSnippet('light', base),
  '',
  'Dark:',
  badgeSnippet('dark', base),
  '',
].join('\r\n');
