// The laptop's track panel: Player first; Code and the tools (Sounds, Log, History, Downloads) are in More, each
// shown in the panel with a way back. Helpers for the specs that move between them.
import { expect, type Page } from '@playwright/test';

/** More > an item ("Code", "Sounds", "History", "Downloads", "Log"). */
export async function fromMore(page: Page, item: string) {
  await page.locator('.more-button').click();
  await page.getByRole('menu').getByRole('menuitem', { name: new RegExp(`^${item}`) }).click();
}

/** The Code view (More > Code); a no-op when it is shown already. */
export async function toCode(page: Page) {
  if (await page.locator('.panel-title', { hasText: /^Code$/ }).isVisible()) return;
  await fromMore(page, 'Code');
  await expect(page.locator('.cm-content')).toBeVisible();
}

/** The Player view: the panel's way back ("‹ Player"); a no-op when the player is shown already. */
export async function toPlayer(page: Page) {
  const back = page.locator('.panel-back-button', { hasText: /^Player$/ });
  if (await back.isVisible()) await back.click();
  await expect(page.getByRole('region', { name: 'Player', exact: true })).toBeVisible();
}

/** A tool's panel from More ("Sounds", "History", "Downloads", "Log"). */
export async function openPanel(page: Page, item: string) {
  await fromMore(page, item);
  await expect(page.locator('.panel-title')).toHaveText(item);
}

export interface Control { label: string; content: boolean; x: number; y: number; w: number; h: number }

/** `content`: a part's name or a section of the parts' ruler. */
export async function visibleControls(page: Page): Promise<Control[]> {
  return page.evaluate(() => {
    const sel = 'button, a[href], input:not([type=hidden]), textarea, select, summary, [role=separator][tabindex], [role=slider], [role=tab], [contenteditable=true]';
    const out: { label: string; content: boolean; x: number; y: number; w: number; h: number }[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      if (el.closest('[inert], [hidden]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility !== 'visible' || Number(cs.opacity) === 0) continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) continue;
      out.push({
        label: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 50),
        content: Boolean(el.closest('.player-section, .player-lane-pick')),
        x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
      });
    }
    return out;
  });
}

/** Every piece of text drawn on the screen now. */
export async function textSizes(page: Page): Promise<{ text: string; px: number }[]> {
  return page.evaluate(() => {
    const out: { text: string; px: number }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? '').trim();
      const el = n.parentElement;
      if (!text || !el || el.closest('.cm-editor, script, style, [inert], [hidden], .visually-hidden, .runtime-frame')) continue;
      // inside a closed popover (<details> not open): not drawn
      const shut = el.closest('details:not([open])');
      if (shut && !el.closest('summary')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility !== 'visible' || Number(cs.opacity) === 0) continue;
      // clipped away (the screen-reader-only words): not drawn
      if (cs.position === 'absolute' && r.width <= 1) continue;
      out.push({ text: text.slice(0, 40), px: parseFloat(cs.fontSize) });
    }
    return out;
  });
}

/** Boxes of `selector` that overlap each other or run out of the window (none expected). */
export async function overlaps(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const els = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[inert], [hidden]'); });
    const boxes = els.map((e) => ({ e, r: e.getBoundingClientRect(), name: (e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 30) }));
    const bad: string[] = [];
    for (const b of boxes) if (b.r.left < -0.5 || b.r.right > innerWidth + 0.5 || b.r.top < -0.5 || b.r.bottom > innerHeight + 0.5) bad.push(`${b.name} runs off the window`);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (x > 1 && y > 1) bad.push(`${a.name} overlaps ${b.name}`);
    }
    return bad;
  }, selector);
}
