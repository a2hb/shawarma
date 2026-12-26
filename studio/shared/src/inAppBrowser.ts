// In-app browsers: a link tapped inside TikTok, Instagram, Facebook and the like opens in the app's own
// browser, where Google refuses to sign anyone in ("Error 403: disallowed_useragent"). The server sends
// those visitors back from /auth/google, and the public pages offer the email code first and a way out to
// the real browser. One list for both, here.

export type InAppBrowser =
  | 'tiktok' | 'instagram' | 'facebook' | 'messenger' | 'threads' | 'snapchat' | 'linkedin' | 'twitter' | 'pinterest' | 'line' | 'wechat'
  | 'webview';

/** Most specific first: Instagram's and Messenger's browsers say Facebook too, and every one on Android is a WebView. */
const APPS: readonly [InAppBrowser, RegExp][] = [
  ['tiktok', /musical_ly|BytedanceWebview|TikTok|trill_\d/i],
  ['instagram', /Instagram/i],
  ['threads', /Barcelona/],
  ['messenger', /FBAN\/Messenger|MessengerForiOS|Orca-Android/i],
  ['facebook', /FBAN|FBAV|FB_IAB|FBIOS/],
  ['snapchat', /Snapchat/i],
  ['linkedin', /LinkedInApp/i],
  ['twitter', /Twitter(Android| for i)/i],
  ['pinterest', /Pinterest/i],
  ['line', /\bLine\/\d/],
  ['wechat', /MicroMessenger/i],
  // any other app's embedded browser on Android ("; wv)"): Google refuses all of them
  ['webview', /Android.*;\s*wv\)/],
];

/** The in-app browser `ua` belongs to, or null (a real browser). */
export function inAppBrowser(ua: string | null | undefined): InAppBrowser | null {
  if (!ua) return null;
  for (const [app, re] of APPS) if (re.test(ua)) return app;
  return null;
}

/** The app's name for a sentence ("TikTok's browser"); a WebView of some other app is "This app". */
export const IN_APP_NAMES: Record<InAppBrowser, string> = {
  tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', messenger: 'Messenger', threads: 'Threads', snapchat: 'Snapchat',
  linkedin: 'LinkedIn', twitter: 'X', pinterest: 'Pinterest', line: 'LINE', wechat: 'WeChat', webview: 'This app',
};

export type Platform = 'ios' | 'android' | 'other';

export function platformOf(ua: string | null | undefined): Platform {
  if (!ua) return 'other';
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

/**
 * The way out to the real browser for `url`: on Android an intent that opens it in Chrome (Chrome missing:
 * the same page, `S.browser_fallback_url`), on iPhone the x-safari- scheme that opens Safari. Null elsewhere.
 */
export function openInBrowserUrl(url: string, platform: Platform): string | null {
  const u = new URL(url);
  const scheme = u.protocol.replace(/:$/, '');
  const rest = `${u.host}${u.pathname}${u.search}`;
  if (platform === 'android') return `intent://${rest}#Intent;scheme=${scheme};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(u.href)};end`;
  if (platform === 'ios') return `x-safari-${scheme}://${rest}`;
  return null;
}
