-- Daily AI budgets the operator sets in the admin view (billing/budgets.ts), instead of only the environment: one
-- row per pool, plus extra amounts for a day or a few (a promotion, a bonus to spend). usage_events learns who each
-- cost was for (`audience`), and rows without an account (songs made before signing up, by `visitor_id`). Only adds
-- tables and columns and relaxes a constraint, so the release before this one runs unchanged beside it.
create table if not exists daily_budgets (
  pool text primary key check (pool in ('visitor', 'free', 'trial', 'global')),
  daily_usd numeric(10, 2) not null check (daily_usd >= 0 and daily_usd <= 1000),
  updated_at timestamptz not null default now(),
  updated_by text
);

-- The seeds (docs: the try-first plan's Money section). Per UTC day: visitors without an account $1, Free's
-- free replies $1, everyone on a trial together $2, and everyone not paying together $5 (the backstop over
-- the three). Worst case $150 a month if every budget is spent every day; the Anthropic workspace limit
-- ($200) leaves room for paying Pro, whose own monthly allowance bounds it.
insert into daily_budgets (pool, daily_usd, updated_by) values
  ('visitor', 1, 'seed'), ('free', 1, 'seed'), ('trial', 2, 'seed'), ('global', 5, 'seed')
on conflict (pool) do nothing;

create table if not exists budget_boosts (
  id bigserial primary key,
  pool text not null check (pool in ('visitor', 'free', 'trial', 'global')),
  extra_usd numeric(10, 2) not null check (extra_usd > 0 and extra_usd <= 1000),
  -- UTC days, both included
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  note text,
  created_by text not null,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);
create index if not exists budget_boosts_days on budget_boosts (starts_on, ends_on) where cancelled_at is null;

alter table usage_events alter column user_id drop not null;
alter table usage_events add column if not exists audience text check (audience in ('paid', 'comp', 'trial', 'free', 'visitor'));
alter table usage_events add column if not exists visitor_id text;
alter table usage_events drop constraint if exists usage_events_owner;
alter table usage_events add constraint usage_events_owner check (user_id is not null or visitor_id is not null);

-- earlier rows, by what each person is now (good enough for history: the free replies are marked exactly)
update usage_events e set audience = case
    when e.free_taste then 'free'
    when exists (select 1 from plan_overrides o where o.user_id = e.user_id) then 'comp'
    when s.status = 'trialing' or (s.trial_end is not null and e.created_at < s.trial_end) then 'trial'
    else 'paid' end
from users u left join subscriptions s on s.user_id = u.id
where u.id = e.user_id and e.audience is null;
