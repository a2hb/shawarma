/**
 * Enter that commits an input method's text (Japanese, Chinese, Korean; the Arabic phone keyboards' suggestions) is
 * not a send. `isComposing` is the standard flag; Safari sends the committing keydown with isComposing false but
 * keyCode 229, so both are read. Works for DOM and React keyboard events.
 */
type Key = { key: string; keyCode?: number; isComposing?: boolean; nativeEvent?: { isComposing?: boolean; keyCode?: number } };

export function composing(e: Key): boolean {
  return Boolean(e.isComposing || e.nativeEvent?.isComposing || e.keyCode === 229 || e.nativeEvent?.keyCode === 229);
}

/** Enter, and not the Enter that ends an input method's composition. */
export function isEnter(e: Key): boolean {
  return e.key === 'Enter' && !composing(e);
}

/** Arrow keys step through `items` (wrapping), Home and End go to the first and last (audit F9). */
export function menuMove(items: HTMLElement[], key: string): void {
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1
    : key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
  items[next]?.focus();
}
