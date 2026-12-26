// Payments in Umami's Revenue report: when Polar says an order is paid (a first payment, a renewal after the
// trial, a top-up), the server sends Umami a `paid` event with the amount. Server-side, because a renewal
// has no visitor on the page. Umami's website id and address come from the built app's own Umami tag
// (studio/app/src/seo/analytics.ts), so there is nothing extra to set; no tag (analytics off, dev) = no events.
// The event carries no person: the amount, the currency and which plan or pack.
import { log } from '../log';

export interface UmamiTarget { websiteId: string; sendUrl: string; hostname: string }
export interface RevenueEvent { revenue: number; currency: string; plan: string }
export type RevenueSink = (e: RevenueEvent) => Promise<void>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Umami's website id and /api/send address from the app's built HTML, or null when it has no Umami tag. */
export function umamiFromHtml(html: string, publicUrl: string): UmamiTarget | null {
  for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
    const tag = m[0];
    const id = /\bdata-website-id\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.replace(/&amp;/g, '&');
    if (!id || !src || !UUID.test(id)) continue;
    try {
      const u = new URL(src);
      if (u.protocol !== 'https:') continue;
      return { websiteId: id, sendUrl: `${u.origin}/api/send`, hostname: new URL(publicUrl).hostname };
    } catch { continue; }
  }
  return null;
}

/** Sends one `paid` event to Umami. Never throws: a payment is never held up by analytics. */
export function umamiRevenueSink(target: UmamiTarget, fetchImpl: typeof fetch = fetch): RevenueSink {
  return async (e) => {
    try {
      const r = await fetchImpl(target.sendUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          // Umami drops events from user agents that look like bots (the isbot list, which has the word "server")
          'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Shawarma/1.0',
        },
        body: JSON.stringify({
          type: 'event',
          payload: {
            website: target.websiteId, hostname: target.hostname, url: '/billing/paid', language: 'en',
            name: 'paid', data: { revenue: e.revenue, currency: e.currency, plan: e.plan },
          },
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) { log.warn('umami revenue event refused', { status: r.status }); return; }
      // Umami 3.4 answers a kept event with its session; a dropped one is a 200 too ({"beep":"boop"} from its bot check)
      const answer = await r.text();
      let kept = false;
      try { kept = Boolean((JSON.parse(answer) as { sessionId?: unknown }).sessionId); } catch { /* not JSON: not kept */ }
      if (!kept) log.warn('umami revenue event dropped', { answer: answer.slice(0, 200) });
    } catch (err) {
      log.warn('umami revenue event failed', { err });
    }
  };
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const currencyOf = (data: Record<string, unknown>) =>
  typeof data.currency === 'string' && /^[a-z]{3}$/i.test(data.currency) ? data.currency.toUpperCase() : 'USD';

/**
 * The `paid` event for a Polar order.paid payload, or null when it has no amount. The amount is net of tax: Polar's
 * net_amount, else the total less tax_amount (Saudi VAT is in the total and is not ours).
 */
export function revenueFromOrder(data: Record<string, unknown>, plan: string): RevenueEvent | null {
  const total = num(data.total_amount) ?? num(data.amount);
  const cents = num(data.net_amount) ?? (total !== null ? total - (num(data.tax_amount) ?? 0) : null);
  if (cents === null || !(cents > 0)) return null;
  return { revenue: Math.round(cents) / 100, currency: currencyOf(data), plan };
}

/**
 * The refunded net amount of a Polar order.refunded payload so far, in cents (Polar's running total less its
 * tax), or null when it says nothing about a refund.
 */
export function refundedNetCents(data: Record<string, unknown>): number | null {
  const full = data.status === 'refunded';
  const refunded = num(data.refunded_amount) ?? (full ? num(data.total_amount) ?? num(data.amount) : null);
  if (refunded === null) return null;
  const tax = num(data.refunded_tax_amount) ?? (full ? num(data.tax_amount) ?? 0 : 0);
  return Math.max(0, refunded - tax);
}

/** A refund as a negative `paid` event of `cents`, so Umami's revenue nets it out. */
export const refundEvent = (data: Record<string, unknown>, plan: string, cents: number): RevenueEvent =>
  ({ revenue: -Math.round(cents) / 100, currency: currencyOf(data), plan });
