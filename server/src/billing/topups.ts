// Top-ups: anyone buys more changes on the spot. Two one-time Polar products, $10 and $20, each adding assistant
// allowance at Pro's own rate (the monthly allowance per dollar of the monthly price: $10 buys about 40 changes in
// the chat). Bought allowance lasts until used, on any plan, and is spent only after the monthly allowance, or
// Free's free changes of the week (consumed as usage is recorded, oldest top-up first). The first $5 pack is no
// longer sold (Polar's fixed fee took 13-16% of it); an order for it that was still open at the switch is recorded
// as before.
import { tx, type Db, type Queryable } from '../db';
import { checkAllowance } from './allowance';
import { PLANS, PRICES } from './plans';

export type TopUpPack = '5' | '10' | '20';
export const TOPUP_PACKS: Record<TopUpPack, { priceUsd: number }> = { 5: { priceUsd: 5 }, 10: { priceUsd: 10 }, 20: { priceUsd: 20 } };
/** The packs people can buy, smallest first (the app and /pricing offer these; studio/app/src/landing/proPrices.ts TOP_UPS). */
export const SOLD_PACKS = ['10', '20'] as const satisfies readonly TopUpPack[];
export type SoldPack = (typeof SOLD_PACKS)[number];
export const isSoldPack = (x: unknown): x is SoldPack => (SOLD_PACKS as readonly unknown[]).includes(x);

/** Assistant allowance (dollars of model cost) a pack adds: Pro's rate, allowance per dollar of the price. */
export const creditFor = (pack: TopUpPack) => (TOPUP_PACKS[pack].priceUsd * PLANS.pro.monthlyAllowanceUsd) / PRICES.month;

/** Share of a month's allowance a pack adds (0.83 for $10). */
export const shareOfMonth = (pack: TopUpPack) => creditFor(pack) / PLANS.pro.monthlyAllowanceUsd;

/** topup5 is the old $5 product: set only so an order for it still counts. */
export interface TopUpProducts { topup5?: string; topup10?: string; topup20?: string }

export function packForProduct(products: TopUpProducts, productId: string | null | undefined): TopUpPack | null {
  if (!productId) return null;
  if (products.topup5 && productId === products.topup5) return '5';
  if (products.topup10 && productId === products.topup10) return '10';
  if (products.topup20 && productId === products.topup20) return '20';
  return null;
}

/** Bought allowance not used yet (refunded top-ups and an ended season excluded). */
export async function topUpLeft(db: Queryable, userId: string, now = new Date()): Promise<number> {
  const r = await db.query<{ left: number }>(
    'select coalesce(sum(greatest(0, credit_usd - used_usd)), 0)::float8 as left from topups where user_id = $1 and not refunded and (expires_at is null or expires_at > $2)', [userId, now]);
  return Math.max(0, r.rows[0].left);
}

type Obj = Record<string, unknown>;
const cents = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The share of a pack's price an order paid, before tax and after any discount, 0..1: a discount code buys a share
 * of the credit, never the whole pack. 1 when the order carries no amounts.
 */
export function paidShare(pack: TopUpPack, order: Obj): number {
  const total = cents(order.total_amount) ?? cents(order.amount);
  const net = cents(order.net_amount) ?? (total !== null ? total - (cents(order.tax_amount) ?? 0) : null);
  if (net === null) return 1;
  // an order in another currency (a riyal price): its amounts are not dollars, so the share is what is left of
  // the order's own price after the discount
  if (typeof order.currency === 'string' && order.currency.toLowerCase() !== 'usd') {
    const subtotal = cents(order.subtotal_amount);
    const discount = cents(order.discount_amount);
    if (subtotal === null || !(subtotal > 0) || discount === null) return 1;
    return Math.min(1, Math.max(0, (subtotal - discount) / subtotal));
  }
  return Math.min(1, Math.max(0, net / (TOPUP_PACKS[pack].priceUsd * 100)));
}

/**
 * A paid top-up order (Polar's order.paid), once per order: credit for the share of the price paid. An order
 * refunded before this arrives has a row already (refundTopUp), which this never changes.
 */
export async function recordTopUp(db: Queryable, userId: string, orderId: string, pack: TopUpPack, now = new Date(), share = 1): Promise<boolean> {
  const r = await db.query(
    `insert into topups (user_id, polar_order_id, pack, price_usd, credit_usd, created_at) values ($1, $2, $3, $4, $5, $6)
     on conflict (polar_order_id) do nothing`,
    [userId, orderId, pack, TOPUP_PACKS[pack].priceUsd, creditFor(pack) * share, now]);
  return (r.rowCount ?? 0) > 0;
}

/**
 * A refunded top-up order (Polar's order.refunded). A full refund voids the pack; a partial one
 * (`partially_refunded`) lowers its credit by the refunded share, never below what was used. Polar's refunded_amount
 * is the running total, so the same refund delivered twice takes nothing more. A refund that arrives before its
 * order.paid writes the row itself, so the late order.paid cannot credit the pack.
 */
export async function refundTopUp(db: Queryable, userId: string | null, orderId: string, pack: TopUpPack, order: Obj = {}, now = new Date()): Promise<void> {
  const total = cents(order.total_amount) ?? cents(order.amount);
  const refunded = cents(order.refunded_amount);
  const partial = order.status === 'partially_refunded' && total !== null && total > 0 && refunded !== null && refunded < total;
  const left = partial ? creditFor(pack) * paidShare(pack, order) * (1 - refunded! / total!) : 0;
  if (!userId) {
    await db.query(
      partial ? 'update topups set credit_usd = greatest(used_usd, least(credit_usd, $2)) where polar_order_id = $1'
        : 'update topups set refunded = true where polar_order_id = $1',
      partial ? [orderId, left] : [orderId]);
    return;
  }
  await db.query(
    `insert into topups (user_id, polar_order_id, pack, price_usd, credit_usd, refunded, created_at) values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (polar_order_id) do update set ${partial ? 'credit_usd = greatest(topups.used_usd, least(topups.credit_usd, excluded.credit_usd))' : 'refunded = true'}`,
    [userId, orderId, pack, TOPUP_PACKS[pack].priceUsd, left, !partial, now]);
}

/**
 * After a reply's cost is recorded: whatever of the period's spend went past the monthly allowance and is not
 * covered yet comes out of the person's top-ups, a season's first (it ends), then oldest first. One charge per
 * person at a time, and what is due is worked out from the period's spend less what the top-ups already covered in
 * it (topup_charges), so rounds recorded together never take the same overage twice; a pack never goes past its
 * credit. `bought`: the round itself was paid with the top-up (spend.ts), so its own cost comes out, whatever the
 * period says: Free has no allowance to go past, and its free changes are never charged.
 */
export async function chargeTopUps(db: Db, userId: string, costUsd: number, now = new Date(), o: { bought?: boolean } = {}): Promise<void> {
  if (!(costUsd > 0)) return;
  await tx(db, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('topup:' || $1::text))`, [userId]);
    const a = await checkAllowance(c, userId, now);
    if (a.plan === 'free' && !o.bought) return;
    // covered already in this period (after an operator's allowance reset, only since then: the spend is)
    const covered = await c.query<{ usd: number }>(
      `select coalesce(sum(t.usd), 0)::float8 as usd from topup_charges t join users u on u.id = t.user_id
        where t.user_id = $1 and t.created_at >= greatest($2::timestamptz, coalesce(u.allowance_reset_at, $2::timestamptz)) and t.created_at < $3`,
      [userId, a.periodStart, a.resetsAt]);
    let due = o.bought ? costUsd : a.spentUsd - a.allowanceUsd - covered.rows[0].usd;
    if (!(due > 1e-9)) return;
    const rows = await c.query<{ id: number; left: number }>(
      `select id, (credit_usd - used_usd)::float8 as left from topups
        where user_id = $1 and not refunded and used_usd < credit_usd and (expires_at is null or expires_at > $2)
        order by expires_at nulls last, created_at, id`, [userId, now]);
    for (const t of rows.rows) {
      if (due <= 1e-9) break;
      const take = Math.min(due, t.left);
      await c.query('update topups set used_usd = least(credit_usd, used_usd + $2) where id = $1', [t.id, take]);
      await c.query('insert into topup_charges (user_id, topup_id, usd, created_at) values ($1, $2, $3, $4)', [userId, t.id, take, now]);
      due -= take;
    }
  });
}
