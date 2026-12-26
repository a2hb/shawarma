// The Game pass and the Season pass: prepared, OFF and hidden. The one switch is Admin, Settings, Passes (`passes`,
// off by default); a pass is offered only when that is on AND its one-time Polar product is named
// (POLAR_PRODUCT_GAME_PASS, POLAR_PRODUCT_SEASON_PASS). While they are off nothing public names them: the app and
// the built pages have no word of them, and /pricing draws their cards from what GET /api/pricing answers.
//
// Game pass, $19 once: one game, up to 12 tracks of the account with every file (WAV, OGG, layers and parts too) and
// 60 changes in the chat, for good (on Free, also room for those tracks and their files). Season pass, $24 once: 80 changes for 6 months, and no renewal; the boards and
// offline play it is meant for are not built, so its product stays unset until they are.
//
// Sold like one track (billing/trackPurchase.ts): recorded only by Polar's signed webhook, once per order; the price
// shown is the price charged or nobody is sent to pay. The changes are bought credit (billing/topups.ts).
import { setting } from '../appSettings/store';
import { tx, type Db, type Queryable } from '../db';
import type { Lang } from '@shawarma/shared';
import { t } from '../i18n';
import type { ProProducts } from './config';
import { COST_PER_CHANGE_USD } from './plans';
import { fullyRefunded, orderMoney } from './trackPurchase';

export type PassKind = 'game' | 'season';
export const PASS_KINDS = ['game', 'season'] as const satisfies readonly PassKind[];
export const isPassKind = (v: unknown): v is PassKind => (PASS_KINDS as readonly unknown[]).includes(v);

/** What each pass costs (US dollars before tax; the same price must be on its Polar product) and holds. */
export const PASSES = {
  game: { priceUsd: 19, changes: 60, tracks: 12, months: null },
  season: { priceUsd: 24, changes: 80, tracks: 0, months: 6 },
} as const satisfies Record<PassKind, { priceUsd: number; changes: number; tracks: number; months: number | null }>;

/** The pass's changes as assistant allowance (dollars of model use), at the rate every page counts changes by. */
export const passCredit = (kind: PassKind) => PASSES[kind].changes * COST_PER_CHANGE_USD;

export const passProduct = (products: ProProducts, kind: PassKind) => (kind === 'game' ? products.gamePass : products.seasonPass);
/** Which pass an order's product is; null when it is not one. */
export const passForProduct = (products: ProProducts, productId: string | null | undefined): PassKind | null =>
  (productId ? PASS_KINDS.find((k) => passProduct(products, k) === productId) ?? null : null);

export async function passOfferStopped(db: Queryable): Promise<boolean> {
  return Boolean((await db.query(`select 1 from offer_stops where offer = 'pass'`)).rowCount);
}
/** True only for the call that stopped it (the operator is told once). */
export async function stopPassOffer(db: Queryable, why: string): Promise<boolean> {
  return ((await db.query(`insert into offer_stops (offer, why) values ('pass', $1) on conflict (offer) do nothing`, [why.slice(0, 500)])).rowCount ?? 0) > 0;
}
export async function clearPassOfferStop(db: Queryable): Promise<boolean> {
  return ((await db.query(`delete from offer_stops where offer = 'pass'`)).rowCount ?? 0) > 0;
}

/** The passes on sale now: the setting on, the product named, and no checkout that charged something else. */
export async function passesOnSale(db: Queryable, products: ProProducts | undefined): Promise<PassKind[]> {
  if (!products || !setting('passes')) return [];
  const ready = PASS_KINDS.filter((k) => passProduct(products, k));
  return ready.length && !(await passOfferStopped(db)) ? ready : [];
}

/** A card /pricing draws as it is: every word and the price come from here, in the page's language. */
export interface OfferCard { id: PassKind; title: string; priceUsd: number; lines: string[]; note: string; button: string }
export async function passCards(db: Queryable, products: ProProducts | undefined, lang: Lang): Promise<OfferCard[]> {
  return (await passesOnSale(db, products)).map((kind) => {
    const p = PASSES[kind];
    const word = (k: 'title' | 'note' | 'button') => t(lang, `pass.${kind}.${k}`);
    const lines = kind === 'game'
      ? [t(lang, 'pass.game.tracks', { tracks: p.tracks }), t(lang, 'pass.game.files'), t(lang, 'pass.changes', { n: p.changes }), t(lang, 'pass.game.use')]
      : [t(lang, 'pass.changes', { n: p.changes }), t(lang, 'pass.season.length', { months: PASSES.season.months })];
    return { id: kind, title: word('title'), priceUsd: p.priceUsd, lines, note: word('note'), button: word('button') };
  });
}

type Obj = Record<string, unknown>;
const lockPerson = (c: Queryable, userId: string) => c.query(`select pg_advisory_xact_lock(hashtext('pass:' || $1::text))`, [userId]);

/** `months` later on the calendar (UTC); the 31st of a longer month becomes the shorter month's last day. */
export function monthsLater(d: Date, months: number): Date {
  const out = new Date(d);
  out.setUTCMonth(out.getUTCMonth() + months);
  if (out.getUTCDate() !== d.getUTCDate()) out.setUTCDate(0);
  return out;
}

/** A paid order for a pass (order.paid), once per order. An order refunded before this arrives has its row already: nothing opens. */
export async function recordPass(db: Db, o: { userId: string; orderId: string; kind: PassKind; order: Obj; now?: Date }): Promise<boolean> {
  const now = o.now ?? new Date();
  const p = PASSES[o.kind];
  const m = orderMoney(o.order);
  const expires = p.months ? monthsLater(now, p.months) : null;
  return tx(db, async (c) => {
    const r = await c.query(
      `insert into pass_purchases (user_id, kind, polar_order_id, currency, amount, subtotal, expires_at, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (polar_order_id) do nothing`, [o.userId, o.kind, o.orderId, m.currency, m.amount, m.subtotal, expires, now]);
    if (!r.rowCount) return false;
    await c.query(
      `insert into topups (user_id, polar_order_id, pack, price_usd, credit_usd, expires_at, created_at) values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (polar_order_id) do nothing`, [o.userId, o.orderId, o.kind, p.priceUsd, passCredit(o.kind), expires, now]);
    return true;
  });
}

/** A refunded pass order: a full refund closes the pass and voids its changes; a partial one (the operator's choice) leaves both. */
export async function refundPass(db: Db, o: { userId: string | null; orderId: string; kind: PassKind; order: Obj; now?: Date }): Promise<void> {
  if (!fullyRefunded(o.order)) return;
  const now = o.now ?? new Date();
  await tx(db, async (c) => {
    const r = await c.query('update pass_purchases set refunded_at = coalesce(refunded_at, $2) where polar_order_id = $1', [o.orderId, now]);
    if (!r.rowCount && o.userId) {
      const m = orderMoney(o.order);
      await c.query(
        `insert into pass_purchases (user_id, kind, polar_order_id, currency, amount, subtotal, refunded_at, created_at) values ($1, $2, $3, $4, $5, $6, $7, $7)
         on conflict (polar_order_id) do update set refunded_at = excluded.refunded_at`, [o.userId, o.kind, o.orderId, m.currency, m.amount, m.subtotal, now]);
    }
    await c.query('update topups set refunded = true where polar_order_id = $1', [o.orderId]);
  });
}

const COVERS = `p.user_id = $1 and p.kind = 'game' and p.refunded_at is null`;

/** Whether a game pass of this account covers this track: it has its place already, or one is free. */
export async function passFor(db: Queryable, userId: string, projectId: string): Promise<'held' | 'free' | null> {
  const r = (await db.query<{ held: boolean | null; room: boolean | null }>(
    `select bool_or(exists (select 1 from pass_tracks t where t.pass_id = p.id and t.project_id = $2)) as held,
            bool_or((select count(*) from pass_tracks t where t.pass_id = p.id) < $3) as room
       from pass_purchases p where ${COVERS}`, [userId, projectId, PASSES.game.tracks])).rows[0];
  return r?.held ? 'held' : r?.room ? 'free' : null;
}

/** The track takes its place on the oldest pass with room, once (inside the caller's transaction). `added`: just now. */
export async function takePlace(c: Queryable, userId: string, projectId: string, now: Date): Promise<{ added: number | null }> {
  await lockPerson(c, userId);
  if (await passFor(c, userId, projectId) !== 'free') return { added: null };
  const r = await c.query<{ pass_id: string }>(
    `insert into pass_tracks (pass_id, project_id, created_at)
     select p.id, $2, $4 from pass_purchases p where ${COVERS} and (select count(*) from pass_tracks t where t.pass_id = p.id) < $3
      order by p.created_at, p.id limit 1 returning pass_id`, [userId, projectId, PASSES.game.tracks, now]);
  return { added: r.rowCount ? Number(r.rows[0].pass_id) : null };
}
export async function givePlaceBack(db: Queryable, passId: number, projectId: string): Promise<void> {
  await db.query('delete from pass_tracks where pass_id = $1 and project_id = $2', [passId, projectId]);
}

/** The addresses of this account's live tracks whose every file a game pass opens (all of them while a place is free). */
export async function passTracks(db: Queryable, userId: string): Promise<string[]> {
  return (await db.query<{ slug: string }>(
    `select pr.slug from projects pr where pr.owner_id = $1 and pr.trashed_at is null and exists (
       select 1 from pass_purchases p where ${COVERS} and (
         exists (select 1 from pass_tracks t where t.pass_id = p.id and t.project_id = pr.id)
         or (select count(*) from pass_tracks t where t.pass_id = p.id) < $2)) order by pr.created_at`, [userId, PASSES.game.tracks])).rows.map((x) => x.slug);
}

/** How many game passes stand for this account: each brings room for its tracks (http/hosted.ts planRoom). */
export async function gamePasses(db: Queryable, userId: string): Promise<number> {
  return (await db.query<{ n: number }>(`select count(*)::int as n from pass_purchases p where ${COVERS}`, [userId])).rows[0].n;
}

/** This account's passes, newest first (the data export). */
export async function passReceipts(db: Queryable, userId: string) {
  return (await db.query<{ kind: string; currency: string; amount: number; created_at: Date; expires_at: Date | null; refunded_at: Date | null; polar_order_id: string }>(
    'select kind, currency, amount, created_at, expires_at, refunded_at, polar_order_id from pass_purchases where user_id = $1 order by created_at desc, id desc', [userId])).rows
    .map((x) => ({ pass: x.kind, currency: x.currency.toUpperCase(), amount: x.amount / 100, paidAt: x.created_at.toISOString(), endsAt: x.expires_at?.toISOString() ?? null, refunded: Boolean(x.refunded_at), orderId: x.polar_order_id }));
}
