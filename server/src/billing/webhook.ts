// Polar webhooks: verify the Standard Webhooks signature, record the delivery by its
// webhook-id so a repeat does nothing, then re-read the customer's state from Polar and write their plan.
import { webhooks } from '@polar-sh/sdk/2026-10';
import { packForProduct, paidShare, recordTopUp, refundTopUp } from './topups';
import { tx, type Db } from '../db';
import type { ProProducts } from './config';
import { passForProduct, PASSES, recordPass, refundPass } from './passes';
import type { PolarApi } from './polar';
import { refundEvent, refundedNetCents, revenueFromOrder, type RevenueSink } from './revenue';
import { syncUserPlan } from './sync';
import { isUuid, orderMatchesShown, orderMoney, recordTrackPurchase, refundTrackPurchase, trackCheckout } from './trackPurchase';

export interface WebhookDeps {
  db: Db;
  polar: PolarApi;
  webhookSecret: string;
  products: ProProducts;
  /** Umami's Revenue report (billing/revenue.ts); absent: payments are not sent to analytics. */
  revenue?: RevenueSink;
  /** One line to the operator when a paid track order needs a hand (billing/trackPurchase.ts). */
  alert?: (message: string) => void;
}

export interface WebhookResult { status: 200 | 202 | 400 | 403 | 409 | 500; body: Record<string, unknown> }

/** A delivery started longer ago than this and not finished died with its process: a retry may take it over. */
export const DELIVERY_LEASE_MS = 5 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Events that can change someone's plan; everything else is recorded and ignored. A refunded order
 * (`order.refunded`) re-reads the state too: Pro ends if Polar ended (or revoked) the subscription with
 * the refund, and stays if Polar still has it running.
 */
export function affectsPlan(type: string): boolean {
  return type.startsWith('subscription.') || type === 'customer.state_changed' || type === 'order.paid'
    || type === 'order.refunded' || type === 'customer.updated' || type === 'customer.deleted';
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' ? v as Obj : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Our user id for an event: the customer's external id, else the user already linked to its Polar customer. */
async function userForEvent(db: Db, type: string, data: Obj | null): Promise<string | null> {
  if (!data) return null;
  const customer = obj(data.customer);
  const external = type.startsWith('customer.') ? str(data.external_id) : str(customer?.external_id);
  let candidate = external;
  if (!candidate) {
    const customerId = type.startsWith('customer.') ? str(data.id) : str(data.customer_id) ?? str(customer?.id);
    if (customerId) {
      const r = await db.query<{ user_id: string }>('select user_id from subscriptions where polar_customer_id = $1', [customerId]);
      candidate = r.rows[0]?.user_id ?? null;
    }
  }
  // the Polar org is shared with other products: an external id that is not one of our users is not ours
  if (!candidate || !UUID.test(candidate)) return null;
  const u = await db.query('select 1 from users where id = $1 and deleted_at is null', [candidate]);
  return u.rowCount ? candidate : null;
}

export async function handlePolarWebhook(deps: WebhookDeps, rawBody: string, headers: Record<string, string>): Promise<WebhookResult> {
  let event: { type: string; data?: unknown };
  try {
    event = await webhooks.validateEvent(rawBody, headers, deps.webhookSecret) as { type: string; data?: unknown };
  } catch (e) {
    if (e instanceof webhooks.PolarWebhookVerificationError) return { status: 403, body: { error: 'Invalid webhook signature' } };
    if (e instanceof webhooks.PolarWebhookUnknownTypeError) {
      // signed by Polar (the signature is checked first) but a type this API version does not know
      return { status: 202, body: { ignored: true } };
    }
    return { status: 400, body: { error: 'Invalid webhook payload' } };
  }

  const id = Object.entries(headers).find(([k]) => k.toLowerCase() === 'webhook-id')?.[1] ?? '';
  // claim the delivery: new, or an earlier attempt that failed (500) or died long ago
  const claimed = await deps.db.query(
    `insert into webhook_events (id, type, started_at) values ($1, $2, now())
     on conflict (id) do update set started_at = now()
       where webhook_events.processed_at is null
         and (webhook_events.started_at is null or webhook_events.started_at < now() - make_interval(secs => $3::double precision / 1000))
     returning 1`,
    [id, event.type, DELIVERY_LEASE_MS]);
  if (!claimed.rowCount) {
    const prev = await deps.db.query<{ processed_at: Date | null }>('select processed_at from webhook_events where id = $1', [id]);
    // processed before: Polar is retrying a delivery we already handled
    if (prev.rows[0]?.processed_at) return { status: 200, body: { duplicate: true } };
    // still running (Polar timed out waiting and retried): not twice at once; Polar retries this later
    return { status: 409, body: { error: 'This delivery is being processed; try again later' } };
  }

  try {
    const data = obj(event.data);
    const product = data ? str(data.product_id) ?? str(obj(data.product)?.id) : null;
    // "Take this track with you": the one-time product that unlocks one track's download (every order event of it:
    // paid, refunded, or updated to refunded)
    const isTrack = Boolean(event.type.startsWith('order.') && product && deps.products.track && product === deps.products.track);
    if (isTrack && data && str(data.id)) await trackOrder(deps, event.type, data, await userForEvent(deps.db, event.type, data));
    if (affectsPlan(event.type)) {
      const userId = await userForEvent(deps.db, event.type, data);
      // a top-up order adds allowance (once per order); a refunded one stops counting
      const pack = data ? packForProduct(deps.products, product) : null;
      const pass = data ? passForProduct(deps.products, product) : null;
      if (isTrack) { /* done above: a track order changes no plan */ }
      // a pass (billing/passes.ts): its changes and its places once per order; refunded in full, both go
      else if (pass && data && str(data.id)) {
        const orderId = str(data.id)!;
        if (event.type === 'order.refunded') await refundPass(deps.db, { userId, orderId, kind: pass, order: data });
        if (event.type === 'order.paid') {
          if (!userId) deps.alert?.(`A paid ${pass} pass order (${orderId}) matches no account here. Nothing was opened: refund it in Polar.`);
          else if (await recordPass(deps.db, { userId, orderId, kind: pass, order: data })) {
            const match = orderMatchesShown(data, { currency: 'usd', amount: PASSES[pass].priceUsd * 100 });
            if (!match.ok) deps.alert?.(`A ${pass} pass order (${orderId}) did not charge the price shown: ${match.why}. Check the product's price in Polar.`);
          }
        }
      }
      else if (pack && data && str(data.id)) {
        // credit for what was paid (a discount buys a share of the pack)
        if (event.type === 'order.paid' && userId) await recordTopUp(deps.db, userId, str(data.id)!, pack, new Date(), paidShare(pack, data));
        if (event.type === 'order.refunded') await refundTopUp(deps.db, userId, str(data.id)!, pack, data);
      } else if (userId) await syncUserPlan(deps.db, deps.polar, userId, deps.products);
      // Shawarma's own products only: the Polar org is shared with other products
      const plan = isTrack ? 'track' : pack ? `topup${pack}` : pass ? `pass-${pass}` : product && product === deps.products.year ? 'pro-year' : product && product === deps.products.month ? 'pro-month' : null;
      // a paid order of ours (a known user): the net amount goes to Umami, never awaited
      if (event.type === 'order.paid' && userId && data && plan && deps.revenue) {
        const paid = revenueFromOrder(data, plan);
        if (paid) void deps.revenue(paid);
      }
      // a refund of ours: the newly refunded net amount goes back out of Umami's revenue, once
      if (event.type === 'order.refunded' && data && plan && str(data.id) && deps.revenue) {
        const cents = await newlyRefundedCents(deps.db, str(data.id)!, refundedNetCents(data));
        if (cents > 0) void deps.revenue(refundEvent(data, plan, cents));
      }
    }
    await deps.db.query('update webhook_events set processed_at = now(), error = null where id = $1', [id]);
    return { status: 200, body: { ok: true } };
  } catch (e) {
    const message = (e as Error).message || String(e);
    // released at once: Polar's retry processes it again
    await deps.db.query('update webhook_events set error = $2, started_at = null where id = $1', [id, message.slice(0, 2000)]).catch(() => {});
    return { status: 500, body: { error: 'Could not process the webhook; Polar will retry it' } };
  }
}

/**
 * An order for one track's download. Paid: the purchase is recorded once and the track unlocked, for the account
 * the order's customer is and the track its checkout was opened for (this server's own record of the checkout
 * first, else the order's metadata). Refunded in full: locked again.
 */
async function trackOrder(deps: WebhookDeps, type: string, data: Obj, userId: string | null): Promise<void> {
  const orderId = str(data.id)!;
  const opened = await trackCheckout(deps.db, str(data.checkout_id));
  const meta = obj(data.metadata);
  const projectId = opened?.project_id ?? (isUuid(meta?.track_id) ? meta!.track_id as string : null);
  if (type === 'order.refunded' || (type.startsWith('order.') && data.status === 'refunded')) {
    await refundTrackPurchase(deps.db, { orderId, order: data, userId, projectId });
    return;
  }
  if (type !== 'order.paid') return;
  if (!userId || !projectId || (opened && opened.user_id !== userId)) {
    deps.alert?.(`A paid "Take this track" order (${orderId}) matches no account and track here. Nothing was unlocked: look at it in Polar and refund it or unlock by hand.`);
    return;
  }
  const money = orderMoney(data);
  const r = await recordTrackPurchase(deps.db, { userId, orderId, projectId, ...money });
  if (r.result === 'duplicate') return;
  if (r.result === 'extra') deps.alert?.(`A second paid "Take this track" order (${orderId}) arrived for a track that is already unlocked. Refund it in Polar.`);
  else if (r.orphan) deps.alert?.(`A paid "Take this track" order (${orderId}) is for a track that is gone from the account. Refund it in Polar.`);
  if (opened) {
    const match = orderMatchesShown(data, opened);
    if (!match.ok) deps.alert?.(`A "Take this track" order (${orderId}) did not charge the price shown: ${match.why}. Check the product's prices in Polar.`);
  }
}

/** How much more of an order's net amount is refunded than was already taken off the revenue (revenue_refunds). */
async function newlyRefundedCents(db: Db, orderId: string, total: number | null): Promise<number> {
  if (total === null || !(total > 0)) return 0;
  return tx(db, async (c) => {
    // one refund of an order at a time, even before its row exists
    await c.query(`select pg_advisory_xact_lock(hashtext('refund:' || $1::text))`, [orderId]);
    const prev = await c.query<{ refunded_cents: number }>('select refunded_cents from revenue_refunds where polar_order_id = $1', [orderId]);
    const before = prev.rows[0]?.refunded_cents ?? 0;
    if (total <= before) return 0;
    await c.query(
      `insert into revenue_refunds (polar_order_id, refunded_cents) values ($1, $2)
       on conflict (polar_order_id) do update set refunded_cents = excluded.refunded_cents, updated_at = now()`, [orderId, Math.round(total)]);
    return total - before;
  });
}
