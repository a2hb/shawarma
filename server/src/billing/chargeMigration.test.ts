// migrations/061_subscription_charge.sql on rows the release before wrote: every paid subscription that exists was
// bought in US dollars at the plan's price, and gets exactly that; nothing else is touched, and a second run (or a
// charge the new server already stored) changes nothing.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import { MIGRATIONS_DIR } from '../db';
import { useKit } from '../testkit';
import { PLAN_PRICES } from './plans';
import { createUser } from './testing';

const kit = useKit();

test('061 gives every running paid subscription its dollar price, and leaves the rest alone', async () => {
  const { db } = kit();
  const row = async (email: string, plan: string, status: string, interval: string | null, polarSub: string | null, charge: [string, number] | null = null) => {
    const id = await createUser(db, email);
    await db.query(
      `insert into subscriptions (user_id, plan, status, billing_interval, polar_subscription_id, charge_currency, charge_amount) values ($1, $2, $3, $4, $5, $6, $7)`,
      [id, plan, status, interval, polarSub, charge?.[0] ?? null, charge?.[1] ?? null]);
    return id;
  };
  const ids = {
    proMonth: await row('pm@example.com', 'pro', 'active', 'month', 'sub_1'),
    proYear: await row('py@example.com', 'pro', 'trialing', 'year', 'sub_2'),
    studioMonth: await row('sm@example.com', 'studio', 'past_due', 'month', 'sub_3'),
    studioYear: await row('sy@example.com', 'studio', 'active', 'year', 'sub_4'),
    free: await row('free@example.com', 'free', 'none', null, null),
    canceled: await row('gone@example.com', 'free', 'canceled', null, 'sub_5'),
    riyals: await row('sar@example.com', 'pro', 'active', 'month', 'sub_6', ['sar', 4900]),
  };
  const sql = await readFile(path.join(MIGRATIONS_DIR, '061_subscription_charge.sql'), 'utf8');
  await db.query(sql);
  await db.query(sql);   // again: the same
  const got = async (id: string) => (await db.query<{ charge_currency: string | null; charge_amount: number | null }>('select charge_currency, charge_amount from subscriptions where user_id = $1', [id])).rows[0];
  const usd = (n: number) => ({ charge_currency: 'usd', charge_amount: n * 100 });
  expect(await got(ids.proMonth)).toEqual(usd(PLAN_PRICES.pro.month));
  expect(await got(ids.proYear)).toEqual(usd(PLAN_PRICES.pro.year));
  expect(await got(ids.studioMonth)).toEqual(usd(PLAN_PRICES.studio.month));
  expect(await got(ids.studioYear)).toEqual(usd(PLAN_PRICES.studio.year));
  expect(await got(ids.free)).toEqual({ charge_currency: null, charge_amount: null });
  expect(await got(ids.canceled)).toEqual({ charge_currency: null, charge_amount: null });
  expect(await got(ids.riyals)).toEqual({ charge_currency: 'sar', charge_amount: 4900 });
});

test('the columns take only a currency code and an amount above 0; the release before can still write its rows', async () => {
  const { db } = kit();
  const id = await createUser(db, 'check@example.com');
  // the release before this one names none of the new columns
  await db.query(`insert into subscriptions (user_id, plan, status, billing_interval) values ($1, 'pro', 'active', 'month')`, [id]);
  await expect(db.query(`update subscriptions set charge_currency = 'US Dollars' where user_id = $1`, [id])).rejects.toThrow();
  await expect(db.query(`update subscriptions set charge_amount = 0 where user_id = $1`, [id])).rejects.toThrow();
});

test('the migrations of this release are 059, 060 and 061, in that order, and only add', async () => {
  const { readdir } = await import('node:fs/promises');
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  const ours = files.filter((f) => f >= '059' && f < '062');
  expect(ours).toEqual(['059_comeback_mail.sql', '060_free_changes_weekly.sql', '061_subscription_charge.sql']);
  for (const f of ours) {
    // (a foreign key's "on delete cascade" deletes nothing here)
    const body = (await readFile(path.join(MIGRATIONS_DIR, f), 'utf8')).split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/on delete (cascade|set null)/g, '');
    expect(body, f).not.toMatch(/\bdrop\b|\brename\b|\bdelete\b|\btruncate\b|alter column|set not null/i);
    // every statement can run again
    for (const st of body.split(';').map((x) => x.trim()).filter(Boolean)) expect(st, f).toMatch(/^(alter table \w+ add column if not exists|create table if not exists|create (unique )?index if not exists|update subscriptions set charge_currency)/i);
  }
});
