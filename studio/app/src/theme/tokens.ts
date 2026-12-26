// Token values for code that draws without CSS (canvas: the piano roll, the video export). They are read
// from tokens.css on the page, so the drawing follows the theme like everything else; never write a value here.

/** The current value of a token, e.g. tokenValue('--text'). */
export function tokenValue(name: `--${string}`): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Calls `fn` when the theme changes (public/theme.js), so a canvas can redraw; returns the unsubscribe. */
export function onThemeChange(fn: () => void): () => void {
  window.addEventListener('shawarma:theme', fn);
  return () => window.removeEventListener('shawarma:theme', fn);
}
