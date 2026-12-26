// The experiment split (public/x.js) in the built pages: it has to run before the page draws, so it was a
// parser-blocking <script src> in <head>, fetched on every page load (no-cache). The build now puts its text inline
// (the server's CSP hashes inline scripts, server/src/http/securityHeaders.ts inlineScriptHashes), and leaves it out
// while it runs no experiment.

export const X_TAG = '<script src="/x.js"></script>';

/** `html` with the x.js tag inlined, or removed when `source` runs no experiment; other pages are left alone. */
export function withExperiment(html: string, source: string): string {
  if (!html.includes(X_TAG)) return html;
  const line = new RegExp(`[ \\t]*${X_TAG.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\n?`);
  if (/var EXPERIMENT = null;/.test(source)) return html.replace(line, '');
  // its comments stay in the repo; the page gets the code
  const code = source.replace(/^\s*\/\/.*\n/gm, '').trim().replace(/<\/script/gi, '<\\/script');
  return html.replace(X_TAG, () => `<script>${code}</script>`);
}
