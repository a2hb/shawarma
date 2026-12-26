// Test helpers for billing: users, spend and subscription rows written straight to the database.
import type { Queryable } from '../db';

export async function createUser(db: Queryable, email: string): Promise<string> {
  const r = await db.query<{ id: string }>('insert into users (email) values ($1) returning id', [email]);
  return r.rows[0].id;
}

export async function addUsage(db: Queryable, userId: string, costUsd: number, at: Date, o: { freeTaste?: boolean; audience?: string } = {}): Promise<void> {
  await db.query(
    `insert into usage_events (user_id, model, input_tokens, output_tokens, cost_usd, created_at, free_taste, audience)
     values ($1, 'claude-opus-5-5', 1000, 100, $2, $3, $4, $5)`,
    [userId, costUsd, at, o.freeTaste ?? false, o.audience ?? (o.freeTaste ? 'free' : null)],
  );
}

export async function setSubscription(db: Queryable, userId: string, s: {
  plan: string; status: string; start?: Date | null; end?: Date | null; cancelAtPeriodEnd?: boolean; trialEnd?: Date | null;
}): Promise<void> {
  await db.query(
    `insert into subscriptions (user_id, plan, status, current_period_start, current_period_end, cancel_at_period_end, trial_end)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (user_id) do update set plan = excluded.plan, status = excluded.status,
       current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end,
       cancel_at_period_end = excluded.cancel_at_period_end, trial_end = excluded.trial_end, updated_at = now()`,
    [userId, s.plan, s.status, s.start ?? null, s.end ?? null, s.cancelAtPeriodEnd ?? false, s.trialEnd ?? null],
  );
}
