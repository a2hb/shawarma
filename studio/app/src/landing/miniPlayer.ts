// The home page's "Now playing" pill (Landing.tsx MiniPlayer): along the bottom, once the visitor has played something and
// the first view (the box, the orb, the visitor's own track) has left the screen. It has no sound of its own: it follows
// whichever player on the page last started (each says data-playing on its button) and its button presses that player's
// own button. On a phone it steps aside while a button of the page is where the pill would be. Counted as mini-play.
import { track } from '../seo/track';
import { phoneQuery } from '../shell/phoneQuery';
import { t } from '../i18n';

/** The name of what a player's button plays. */
export function playerName(btn: HTMLElement): string {
  if (btn.dataset.name) return btn.dataset.name;
  const song = btn.querySelector('.ld-song-name')?.textContent?.trim();
  if (song) return song.replace(/^[“"«]|[”"»]$/g, '');
  return t('site.mini.yours');
}

/** The cover a player's button shows (tokens.css --cover-<name>): its own, or the visitor's song's. */
export const playerCover = (btn: HTMLElement) => btn.dataset.cover ?? 'yours';

/** Whether the pill is out of sight: until something was played, while the first view shows, while it would cover a button of the page. */
export function miniHidden(s: { played: boolean; firstView: boolean; overBox: boolean }): boolean {
  return !s.played || s.firstView || s.overBox;
}

export function installMiniPlayer(doc: Document, root: HTMLElement): () => void {
  const mini = root.querySelector<HTMLElement>('[data-mini]');
  const toggle = mini?.querySelector<HTMLButtonElement>('[data-mini-toggle]');
  const nameEl = mini?.querySelector<HTMLElement>('[data-mini-name]');
  const stateEl = mini?.querySelector<HTMLElement>('[data-mini-state]');
  if (!mini || !toggle || !nameEl || !stateEl) return () => {};
  const win = doc.defaultView ?? window;
  // what plays, or played last; nothing (and no player) until the visitor plays something
  let current: HTMLElement | null = null;
  let firstView = true;
  let overBox = false;
  const phone = () => Boolean(win.matchMedia?.(phoneQuery()).matches);

  const paint = () => {
    const on = current?.dataset.playing === 'true';
    const name = current ? playerName(current) : '';
    mini.hidden = miniHidden({ played: Boolean(current?.isConnected), firstView, overBox });
    mini.dataset.on = String(on);
    // only what changed: a write that changes nothing is still a mutation
    const state = t(on ? 'site.mini.playing' : 'site.mini.paused');
    if (nameEl.textContent !== name) nameEl.textContent = name;
    if (stateEl.textContent !== state) stateEl.textContent = state;
    if (current) mini.style.setProperty('--mini-art', `var(--cover-${playerCover(current)})`);
    toggle.setAttribute('aria-label', t(on ? 'site.mini.pauseName' : 'site.mini.playName', { name }));
  };

  // a player's button says it plays: that is what the mini player follows now
  const watch = new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target as HTMLElement;
      if (el.closest('[data-mini]')) continue;
      if (el.dataset.playing === 'true') current = el;
    }
    paint();
  });
  watch.observe(root, { subtree: true, attributes: true, attributeFilter: ['data-playing'] });

  const hero = root.querySelector('.hm-hero');
  const io = hero && 'IntersectionObserver' in win ? new win.IntersectionObserver(([e]) => { firstView = e.intersectionRatio > 0.1; paint(); }, { threshold: [0, 0.1, 0.2] }) : null;
  if (io && hero) io.observe(hero);

  // the pill's place along the bottom of a phone (home.css: --hm-mini-pill, --sp-3 from the edge), with a gap above it
  const guarded = Array.from(root.querySelectorAll<HTMLElement>('.hm-price-make, .hm-price .ld-cta, .hm-claude summary'));
  const px = (name: string) => parseFloat(win.getComputedStyle(doc.documentElement).getPropertyValue(name)) || 0;
  let frame = 0;
  const measure = () => {
    frame = 0;
    const top = win.innerHeight - px('--hm-mini-pill') - 2 * px('--sp-3');
    const next = guarded.some((el) => { const r = el.getBoundingClientRect(); return r.height > 0 && phone() && r.bottom > top && r.top < win.innerHeight; });
    if (next !== overBox) { overBox = next; paint(); }
  };
  const onMove = () => { if (!frame) frame = win.requestAnimationFrame(measure); };
  win.addEventListener('scroll', onMove, { passive: true });
  win.addEventListener('resize', onMove);
  measure();

  const onToggle = () => {
    if (!current?.isConnected) return;
    track('mini-play', { action: current.dataset.playing === 'true' ? 'pause' : 'play' }, win);
    current.click();
  };
  toggle.addEventListener('click', onToggle);
  paint();
  return () => {
    watch.disconnect();
    io?.disconnect();
    win.removeEventListener('scroll', onMove);
    win.removeEventListener('resize', onMove);
    if (frame) win.cancelAnimationFrame(frame);
    toggle.removeEventListener('click', onToggle);
    mini.hidden = true;
  };
}
