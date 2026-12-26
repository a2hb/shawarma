-- Only adds columns and tables (and fills the new columns of existing rows), so the release before this one runs
-- unchanged beside it.

-- email/mailer.ts: when a send was claimed, so a 'sending' row left by a crash can be taken over
alter table email_log add column if not exists claimed_at timestamptz;

-- billing/webhook.ts: when a delivery started, so Polar's retry of a delivery still running waits
alter table webhook_events add column if not exists started_at timestamptz;

-- billing/sync.ts and allowance.ts:
--   past_due_since when Polar first said past_due; the grace period runs 7 days from it
--   allowance_anchor the first paid period's start: monthly allowance windows count from it, so a plan switch that
--     moves Polar's period start does not open a fresh allowance
--   state_read_at when the Polar state written here was read; an older read never overwrites a newer one
alter table subscriptions add column if not exists past_due_since timestamptz;
alter table subscriptions add column if not exists allowance_anchor timestamptz;
alter table subscriptions add column if not exists state_read_at timestamptz;
update subscriptions set past_due_since = coalesce(current_period_start, updated_at) where status = 'past_due' and past_due_since is null;
update subscriptions set allowance_anchor = current_period_start where status = 'active' and allowance_anchor is null;

-- billing/topups.ts: each amount taken from a top-up, with its time, so a charge counts only the overage not covered
-- yet in this allowance period. What was used before this migration counts as taken now.
create table if not exists topup_charges (
  id bigserial primary key,
  user_id uuid not null references users on delete cascade,
  topup_id bigint not null references topups on delete cascade,
  usd numeric(12, 6) not null check (usd > 0),
  created_at timestamptz not null default now()
);
create index if not exists topup_charges_user on topup_charges (user_id, created_at);
insert into topup_charges (user_id, topup_id, usd)
  select t.user_id, t.id, t.used_usd from topups t
  where t.used_usd > 0 and not exists (select 1 from topup_charges c where c.topup_id = t.id);

-- billing/webhook.ts: how much of each refunded order was already taken off Umami's revenue; Polar's refunded_amount
-- is the running total, so only the new part is sent
create table if not exists revenue_refunds (
  polar_order_id text primary key,
  refunded_cents bigint not null default 0,
  updated_at timestamptz not null default now()
);
