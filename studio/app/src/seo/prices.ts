// The public pages are prerendered with DEFAULT_PRICES; this puts in the server's prices (GET /api/pricing)
// when they differ, so the server's PRICES stay the one source, and the same answer says whether this visitor is signed
// in (the session cookie is HttpOnly, and /api/me would answer every signed-out visitor with a 401). Fails quietly: the
// defaults stay.
import { localForAll, payNote, readLocal, sar, shownPrice, usd, vatIncluded, vatNote, yearlySaving, type LocalOffer, type PriceItem, type ProPrices } from '../landing/proPrices';
import { href, lang, t } from '../i18n';
import { RIGHTS_SHORT } from '@shawarma/shared';

/** Puts `p` into the elements marked data-price="month|year|saving", or with `prefix` (Studio's: "studio-month", ...). */
export function applyPrices(doc: Document, p: ProPrices, prefix = ''): void {
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-price]'))) {
    const raw = el.dataset.price ?? '';
    if (prefix ? !raw.startsWith(prefix) : raw.includes('-')) continue;
    const k = raw.slice(prefix.length);
    if (k === 'month' || k === 'year') el.textContent = usd(p[k]);
    if (k === 'saving') { const s = yearlySaving(p); el.textContent = s ? ` (${s})` : ''; }
  }
}

/** A data-price key's item: Pro's keys have no prefix ("month"), the others are the item's own name. */
const itemOf = (key: string): PriceItem | null => {
  const item = key === 'month' || key === 'year' ? `pro-${key}` : key;
  return /^(pro|studio)-(month|year)$|^topup-(10|20)$/.test(item) ? item as PriceItem : null;
};

/**
 * A visitor in Saudi Arabia (the server's `local` offer, already known to cover every price here): each marked price with a riyal amount becomes it
 * ("SAR 49"), ", VAT included" goes after the marked monthly prices, Free's price is SAR 0, the tax line says what
 * holds for riyals and dollars, and the page says how to pay. An item with no riyal amount keeps its dollars.
 */
export function applyLocal(doc: Document, local: LocalOffer): void {
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-price]'))) {
    const key = el.dataset.price ?? '';
    const item = itemOf(key);
    const amount = item ? local.amounts[item] : undefined;
    if (amount !== undefined) el.textContent = sar(amount);
    else if (key === 'free') el.textContent = sar(0);
    else if (key === 'vat') el.textContent = vatNote(local);
    else if (key === 'pay') el.textContent = ` ${payNote()}`;
    else if (key.startsWith('incl-')) {
      const of = itemOf(key.slice('incl-'.length));
      if (of && local.amounts[of] !== undefined) el.textContent = vatIncluded();
    } else if (key === 'saving' || key === 'studio-saving') {
      // both prices in riyals: the saving is theirs. One in riyals, one in dollars: no saving can be said.
      const plan = key === 'saving' ? 'pro' : 'studio';
      const m = local.amounts[`${plan}-month`];
      const y = local.amounts[`${plan}-year`];
      if (m !== undefined && y !== undefined) { const text = yearlySaving({ month: m, year: y }); el.textContent = text ? ` (${text})` : ''; }
      else if (m !== undefined || y !== undefined) el.textContent = '';
    }
  }
}

/** What the server sells besides the plans now (GET /api/pricing): an offer that is off is not in the answer, and the page says nothing of it. */
export interface Offers { track?: { priceUsd: number }; cards?: OfferCard[] }
/** A one-time offer whose words all come from the server, in the page's language. Dollars only. */
export interface OfferCard { id: string; title: string; priceUsd: number; lines: string[]; note: string; button: string }
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
export const readCards = (v: unknown): OfferCard[] => (Array.isArray(v) ? v : []).filter((c): c is OfferCard =>
  Boolean(c) && text(c.id) && text(c.title) && text(c.button) && typeof c.note === 'string' && typeof c.priceUsd === 'number' && c.priceUsd > 0 && Array.isArray(c.lines) && c.lines.every(text));

/** Buying an offer from its card: signed out, sign in and come back here; else on to the payment page. */
async function buy(card: OfferCard, button: HTMLButtonElement, say: (text: string) => void): Promise<void> {
  button.disabled = true;
  try {
    const r = await fetch('/api/billing/offer', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ui-lang': lang() }, body: JSON.stringify({ offer: card.id, amount: card.priceUsd }) });
    if (r.status === 401) { location.assign(`/auth/google?return=${encodeURIComponent(href('/pricing'))}`); return; }
    const v = (await r.json()) as { url?: string; error?: string };
    if (r.ok && v.url) { location.assign(v.url); return; }
    say(v.error ?? t('site.pricing.buyFailed'));
  } catch { say(t('site.pricing.buyFailed')); }
  button.disabled = false;
}

function showCards(doc: Document, cards: readonly OfferCard[]): void {
  const row = doc.querySelector('[data-offers]');
  if (!row) return;
  for (const c of cards) {
    const card = put(row, 'section', '', 'ld-plan');
    card.dataset.offer = c.id;
    put(card, 'h3', c.title);
    put(put(card, 'p', '', 'ld-price'), 'span', usd(c.priceUsd));
    const list = put(card, 'ul', '');
    for (const l of c.lines) put(list, 'li', l);
    const button = put(card, 'button', c.button, 'ld-pill ld-pill-line') as HTMLButtonElement;
    button.type = 'button';
    const note = put(card, 'p', c.note, 'ld-plan-note');
    note.setAttribute('role', 'status');
    button.addEventListener('click', () => void buy(c, button, (m) => { note.textContent = m; }));
  }
}

/** Every item whose price this page shows, with what is about to be put in: the riyal rule looks at all of them. */
export function itemsShown(doc: Document, offers: Offers = {}): PriceItem[] {
  const items = new Set<PriceItem>();
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-price]'))) { const i = itemOf(el.dataset.price ?? ''); if (i) items.add(i); }
  if (offers.track && doc.querySelector('[data-offer]')) items.add('track');
  return [...items];
}

const put = (el: Element, tag: string, text: string, className?: string): HTMLElement => {
  const child = el.ownerDocument.createElement(tag);
  child.textContent = text;
  if (className) child.className = className;
  el.append(child);
  return child;
};

/** /pricing: "One track", on its own card and in the rows of what it covers, while the server sells it. */
export function showOffers(doc: Document, offers: Offers, local: LocalOffer | null): void {
  if (offers.cards?.length) showCards(doc, offers.cards);
  if (!offers.track) return;
  const price = shownPrice('track', offers.track.priceUsd, local).text;
  for (const row of Array.from(doc.querySelectorAll<HTMLElement>('[data-offer="track-row"]'))) {
    row.replaceChildren();
    put(row, 'span', row.dataset.use ?? '');
    put(row, 'a', t('site.pricing.making.track', { price })).setAttribute('href', '#pay-once');
    row.hidden = false;
  }
  const card = doc.querySelector<HTMLElement>('[data-offer="track"]');
  if (!card) return;
  card.replaceChildren();
  put(card, 'h3', t('site.pricing.track'));
  put(put(card, 'p', '', 'ld-price'), 'span', price);
  const list = put(card, 'ul', '');
  put(list, 'li', t('site.pricing.track.files'));
  put(list, 'li', RIGHTS_SHORT.track[lang()]);
  put(card, 'p', t('site.pricing.track.how'), 'ld-plan-note');
  card.hidden = false;
}

/** Someone signed in: the header's Sign in becomes My tracks. A page is built once for everyone, so the prerendered one says Sign in. */
export function showSignedIn(doc: Document): void {
  const pill = doc.querySelector<HTMLElement>('.ld-nav .ld-pill');
  if (!pill?.getAttribute('href')?.startsWith('/auth/')) return;   // the coming-soon header has no sign-in
  pill.textContent = t('site.nav.myTracks');
  pill.setAttribute('href', href('/'));
}

export async function loadPrices(doc: Document, f: typeof fetch = fetch): Promise<void> {
  if (!doc.querySelector('[data-price]')) return;
  try {
    const r = await f('/api/pricing', { headers: { 'x-ui-lang': lang() } });
    if (!r.ok) return;
    const { prices, studio, signedIn, local, track, offers: more } = (await r.json()) as { track?: { priceUsd?: unknown }; offers?: unknown; prices?: Partial<ProPrices>; studio?: { prices?: Partial<ProPrices> }; signedIn?: boolean; local?: unknown };
    if (signedIn === true) showSignedIn(doc);
    if (typeof prices?.month === 'number' && typeof prices?.year === 'number') applyPrices(doc, { month: prices.month, year: prices.year });
    const sp = studio?.prices;
    if (typeof sp?.month === 'number' && typeof sp?.year === 'number') applyPrices(doc, { month: sp.month, year: sp.year }, 'studio-');
    const offers: Offers = typeof track?.priceUsd === 'number' && track.priceUsd > 0 ? { track: { priceUsd: track.priceUsd } } : {};
    offers.cards = readCards(more);
    // riyals for a visitor in Saudi Arabia, after the dollars, and only when every price on this page has them
    // (an offer card has a dollar price only)
    const offer = offers.cards.length ? null : localForAll(readLocal(local), itemsShown(doc, offers));
    if (offer) applyLocal(doc, offer);
    showOffers(doc, offers, offer);
  } catch { /* keep the prerendered prices */ }
}
