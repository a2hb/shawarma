// Makes the prerendered room of /table live: React only here, on this page (seo/client.ts loads this file for it).
import { useEffect } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { PublicRoom } from './PublicRoom';
import { preparePublic } from './preparePublic';
import { READY } from './ready';
import './tablePage.css';   // in this page's own style file, which scripts/prerender.mjs links in its head

/** Says when the room answers taps: a parent's effect runs after those of the room in it. */
function Live({ onLive }: { onLive(): void }) {
  useEffect(onLive, []);   // eslint-disable-line react-hooks/exhaustive-deps
  return <PublicRoom />;
}

export function mountTable(doc: Document): void {
  const el = doc.querySelector<HTMLElement>('[data-table-room]');
  if (!el) return;
  const cards = () => Array.from(el.querySelectorAll<HTMLButtonElement>('[data-scene]'));
  const onLive = () => {
    if (el.dataset.live !== undefined) return;
    el.dataset.live = '';
    // a tap before the room was live is not lost: public/theme.js kept it and lit the card
    const place = cards().findIndex((c) => c.dataset.scene === el.dataset.early);
    cards().forEach((c) => c.classList.remove('coming'));
    if (place < 0) return;
    // by its place, once the room shows the table of the address: a link to one table (#sea) had the first table's cards
    const table = READY.find((r) => r.id === window.location.hash.slice(1))?.id ?? '';
    let frames = 0;
    const play = () => { const c = cards()[place]; if (c?.dataset.scene?.startsWith(table) || ++frames > 60) c?.click(); else requestAnimationFrame(play); };
    requestAnimationFrame(play);
  };
  void preparePublic().then(() => { hydrateRoot(el, <Live onLive={onLive} />); });
}
