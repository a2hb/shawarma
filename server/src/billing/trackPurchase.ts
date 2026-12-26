// "Take this track with you": one payment unlocks the WAV and MP3 download of ONE track, for the account that owns
// it, for good: every later version of that track too. It gives nothing else (no chat changes, no other track, no
// parts pack). A copy of the track is a new track and is not unlocked; a shared copy or a remix in someone else's
// account is theirs, not unlocked.
//
// Sold like a top-up (billing/topups.ts): a one-time Polar product (POLAR_PRODUCT_TRACK), a checkout from the
// billing routes, and the purchase recorded only by Polar's signed webhook (order.paid), once per order. A full
// refund (or a dispute Polar settles as one) locks the download again. Without the product's id the offer does not
// exist and the download wall sells only Pro, as before.
import { tx, type Db, type Queryable } from '../db';
import type { CheckoutMoney } from './localPrice';

/**
 * The price in US dollars, before tax, for everyone who is not shown riyals. The riyal twin is SAR_PRICES.track in
 * billing/localPrice.ts (SAR 19, VAT inside). A new amount here needs the same price on the Polar product first: a
 * checkout that would charge anything else is refused (usdCheckoutMatches).
 */
export const TRACK_PRICE_USD = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

type Obj = Record<string, unknown>;
const cents = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Whether Polar's checkout charges exactly `usd` dollars before tax (dollar prices have tax added at checkout, as
 * every dollar price of Shawarma): the currency is USD and the price is that amount. A checkout that does not say
 * its currency or its price is not trusted.
 */
export function usdCheckoutMatches(c: CheckoutMoney, usd: number): { ok: true } | { ok: false; why: string } {
  if (c.currency?.toLowerCase() !== 'usd') return { ok: false, why: `currency ${c.currency ?? 'unknown'}` };
  if (c.amount !== usd * 100) return { ok: false, why: `amount ${c.amount != null ? c.amount / 100 : 'unknown'}` };
  return { ok: true };
}

/** This account's live track with this address (the app's track id is its slug), or null: unknown, in the trash, or someone else's. */
export async function trackOf(db: Queryable, userId: string, slug: string): Promise<{ id: string; name: string } | null> {
  const r = await db.query<{ id: string; name: string }>(
    'select id, name from projects where owner_id = $1 and slug = $2 and trashed_at is null', [userId, slug]);
  return r.rows[0] ?? null;
}

/** Whether this account has paid for this track (by the track's id) and the payment stands. */
export async function ownsTrack(db: Queryable, userId: string, projectId: string): Promise<boolean> {
  const r = await db.query(
    'select 1 from track_purchases where user_id = $1 and project_id = $2 and refunded_at is null and not extra limit 1', [userId, projectId]);
  return Boolean(r.rowCount);
}

/** The same by the track's address in the app: only a live track that this account owns. */
export async function ownsTrackBySlug(db: Queryable, userId: string, slug: string): Promise<boolean> {
  const r = await db.query(
    `select 1 from track_purchases tp join projects p on p.id = tp.project_id and p.owner_id = tp.user_id
      where tp.user_id = $1 and p.slug = $2 and p.trashed_at is null and tp.refunded_at is null and not tp.extra limit 1`, [userId, slug]);
  return Boolean(r.rowCount);
}

/** The addresses (slugs) of this account's live tracks that are paid for: what the app unlocks Download for. */
export async function tracksTaken(db: Queryable, userId: string): Promise<string[]> {
  const r = await db.query<{ slug: string }>(
    `select p.slug from track_purchases tp join projects p on p.id = tp.project_id and p.owner_id = tp.user_id
      where tp.user_id = $1 and p.trashed_at is null and tp.refunded_at is null and not tp.extra order by tp.created_at`, [userId]);
  return r.rows.map((x) => x.slug);
}

/** A checkout this server opened for a track, kept so the paid order finds its track (migration 072). */
export async function noteTrackCheckout(db: Queryable, o: { checkoutId: string; userId: string; projectId: string; currency: 'usd' | 'sar'; amount: number }): Promise<void> {
  await db.query(
    `insert into track_checkouts (checkout_id, user_id, project_id, currency, amount) values ($1, $2, $3, $4, $5)
     on conflict (checkout_id) do nothing`, [o.checkoutId, o.userId, o.projectId, o.currency, o.amount]);
}

/** Whether the track offer is stopped (a checkout did not charge the price shown; offer_stops, migration 072). */
export async function trackOfferStopped(db: Queryable): Promise<boolean> {
  return Boolean((await db.query(`select 1 from offer_stops where offer = 'track'`)).rowCount);
}

/** Stops the track offer on every server. True only for the call that stopped it (so the operator is told once). */
export async function stopTrackOffer(db: Queryable, why: string): Promise<boolean> {
  const r = await db.query(`insert into offer_stops (offer, why) values ('track', $1) on conflict (offer) do nothing`, [why.slice(0, 500)]);
  return (r.rowCount ?? 0) > 0;
}

/** The owner fixed the product's price: the offer is back on every server. True when a stop was cleared. */
export async function clearTrackOfferStop(db: Queryable): Promise<boolean> {
  return ((await db.query(`delete from offer_stops where offer = 'track'`)).rowCount ?? 0) > 0;
}

/** An unpaid checkout is kept this long (a late webhook still finds its track), then removed by the hourly job. */
export const TRACK_CHECKOUT_DAYS = 30;

/**
 * Removes checkouts opened more than TRACK_CHECKOUT_DAYS ago that no paid order followed (no purchase of that track by
 * that account after the checkout was opened). Returns how many went.
 */
export async function purgeUnpaidTrackCheckouts(db: Queryable, now = new Date()): Promise<number> {
  const r = await db.query(
    `delete from track_checkouts c where c.created_at < $1
       and not exists (select 1 from track_purchases p where p.user_id = c.user_id and p.project_id = c.project_id and p.created_at >= c.created_at)`,
    [new Date(now.getTime() - TRACK_CHECKOUT_DAYS * 864e5)]);
  return r.rowCount ?? 0;
}

export interface TrackCheckoutRow { user_id: string; project_id: string; currency: string; amount: number }
export async function trackCheckout(db: Queryable, checkoutId: string | null): Promise<TrackCheckoutRow | null> {
  if (!checkoutId) return null;
  const r = await db.query<TrackCheckoutRow>('select user_id, project_id, currency, amount from track_checkouts where checkout_id = $1', [checkoutId]);
  return r.rows[0] ?? null;
}

/**
 * What an order says was paid, in the order's own currency (cents): `amount` the total with tax, `subtotal` the price
 * before tax (Polar's net amount, else its subtotal; null when it names neither).
 */
export function orderMoney(order: Obj): { currency: string; amount: number; subtotal: number | null } {
  const currency = typeof order.currency === 'string' && /^[a-z]{3}$/i.test(order.currency) ? order.currency.toLowerCase() : 'usd';
  const before = cents(order.net_amount) ?? cents(order.subtotal_amount);
  return { currency, amount: Math.max(0, Math.round(cents(order.total_amount) ?? cents(order.amount) ?? 0)), subtotal: before === null ? null : Math.max(0, Math.round(before)) };
}

/**
 * Whether an order charged the price its checkout showed: the same currency, and the shown amount is the order's
 * total (a riyal price has tax inside) or its price before tax (a dollar price has tax on top). Unknown amounts
 * count as a match: only a clear difference is reported.
 */
export function orderMatchesShown(order: Obj, shown: { currency: string; amount: number }): { ok: true } | { ok: false; why: string } {
  const currency = typeof order.currency === 'string' ? order.currency.toLowerCase() : null;
  if (currency && currency !== shown.currency) return { ok: false, why: `charged in ${currency}, shown in ${shown.currency}` };
  const sums = [order.total_amount, order.net_amount, order.subtotal_amount, order.amount].map(cents).filter((x): x is number => x !== null);
  if (sums.length && !sums.includes(shown.amount)) return { ok: false, why: `charged ${Math.max(...sums) / 100}, shown ${shown.amount / 100}` };
  return { ok: true };
}

export type Recorded = 'recorded' | 'duplicate' | 'extra';

/**
 * A paid order for a track (Polar's order.paid), once per order. 'duplicate': this order is known (a webhook
 * replay, or its refund came first), nothing changes. 'extra': the track was already unlocked by another order
 * (two checkouts open at once): the order is kept, unlocks nothing more, and the operator refunds it. `orphan`:
 * the track is gone for good or is not this account's; the payment is kept in the receipts and unlocks nothing.
 */
export async function recordTrackPurchase(db: Db, o: { userId: string; orderId: string; projectId: string; currency: string; amount: number; subtotal?: number | null; now?: Date }): Promise<{ result: Recorded; orphan: boolean }> {
  return tx(db, async (c) => {
    // one order at a time for an account's track: two paid orders never both become the unlocking one
    await c.query(`select pg_advisory_xact_lock(hashtext('track:' || $1::text || ':' || $2::text))`, [o.userId, o.projectId]);
    const known = await c.query('select 1 from track_purchases where polar_order_id = $1', [o.orderId]);
    if (known.rowCount) return { result: 'duplicate' as const, orphan: false };
    const track = await c.query<{ name: string }>('select name from projects where id = $1 and owner_id = $2', [o.projectId, o.userId]);
    const extra = await ownsTrack(c, o.userId, o.projectId);
    await c.query(
      `insert into track_purchases (user_id, project_id, track_name, polar_order_id, currency, amount, subtotal, extra, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (polar_order_id) do nothing`,
      [o.userId, o.projectId, track.rows[0]?.name ?? '', o.orderId, o.currency, o.amount, o.subtotal ?? null, extra, o.now ?? new Date()]);
    return { result: extra ? 'extra' as const : 'recorded' as const, orphan: !track.rowCount };
  });
}

/** Whether a refund event refunds the whole order: everything but Polar's `partially_refunded` with less than the total back. */
export function fullyRefunded(order: Obj): boolean {
  const total = cents(order.total_amount) ?? cents(order.amount);
  const refunded = cents(order.refunded_amount);
  const partial = order.status === 'partially_refunded' && total !== null && total > 0 && refunded !== null && refunded < total;
  return !partial;
}

/**
 * A refunded track order (a refund, or a dispute Polar settles as one). A full refund locks the download again; a
 * partial one (the operator's choice) leaves it. A refund that arrives before its order.paid writes the row itself,
 * refunded, so the late order.paid unlocks nothing. If another paid order for the same track was waiting as
 * `extra`, it becomes the one that unlocks. Returns whether a purchase was locked now.
 */
export async function refundTrackPurchase(db: Db, o: { orderId: string; order: Obj; userId: string | null; projectId: string | null; now?: Date }): Promise<boolean> {
  if (!fullyRefunded(o.order)) return false;
  const now = o.now ?? new Date();
  return tx(db, async (c) => {
    const row = (await c.query<{ user_id: string; project_id: string; refunded_at: Date | null; extra: boolean }>(
      'select user_id, project_id, refunded_at, extra from track_purchases where polar_order_id = $1 for update', [o.orderId])).rows[0];
    if (!row) {
      if (!o.userId || !o.projectId) return false;
      const m = orderMoney(o.order);
      await c.query(
        `insert into track_purchases (user_id, project_id, polar_order_id, currency, amount, subtotal, refunded_at, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $7) on conflict (polar_order_id) do nothing`, [o.userId, o.projectId, o.orderId, m.currency, m.amount, m.subtotal, now]);
      return false;
    }
    if (row.refunded_at) return false;
    await c.query(`select pg_advisory_xact_lock(hashtext('track:' || $1::text || ':' || $2::text))`, [row.user_id, row.project_id]);
    await c.query('update track_purchases set refunded_at = $2 where polar_order_id = $1', [o.orderId, now]);
    if (!row.extra) {
      await c.query(
        `update track_purchases set extra = false where id = (
           select id from track_purchases where user_id = $1 and project_id = $2 and extra and refunded_at is null order by created_at, id limit 1)`,
        [row.user_id, row.project_id]);
    }
    return true;
  });
}

/** One line of the account's receipts (GET /api/billing/tracks) and of the data export. */
export interface TrackReceipt {
  /** The track's name now, or as it was when paid for (deleted since). */
  track: string;
  /** The track's address in the app while it is live (not in the trash, not deleted); null otherwise. */
  slug: string | null;
  /** 'USD', 'SAR'. */
  currency: string;
  /** What was paid with tax, in whole units (19, 5.75). */
  amount: number;
  paidAt: string;
  refunded: boolean;
  /** Polar's order id (the receipt Polar mailed names it). */
  orderId: string;
}

/** This account's track purchases, newest first (an `extra` order shows too: it was paid). */
export async function trackReceipts(db: Queryable, userId: string): Promise<TrackReceipt[]> {
  const r = await db.query<{ name: string | null; track_name: string; slug: string | null; currency: string; amount: number; created_at: Date; refunded_at: Date | null; polar_order_id: string }>(
    `select p.name, tp.track_name, case when p.trashed_at is null then p.slug end as slug, tp.currency, tp.amount, tp.created_at, tp.refunded_at, tp.polar_order_id
       from track_purchases tp left join projects p on p.id = tp.project_id and p.owner_id = tp.user_id
      where tp.user_id = $1 order by tp.created_at desc, tp.id desc`, [userId]);
  return r.rows.map((x) => ({
    track: x.name ?? x.track_name, slug: x.slug ?? null, currency: x.currency.toUpperCase(), amount: x.amount / 100,
    paidAt: x.created_at.toISOString(), refunded: Boolean(x.refunded_at), orderId: x.polar_order_id,
  }));
}
