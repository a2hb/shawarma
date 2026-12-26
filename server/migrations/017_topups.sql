-- Top-ups (billing/topups.ts): one row per paid top-up order, the assistant allowance it added and how much
-- of it has been used. Lasts until used; a refund stops it counting.
-- Only adds a table: the release before this one runs unchanged beside it.
create table topups (
  id bigserial primary key,
  user_id uuid not null references users on delete cascade,
  polar_order_id text not null unique,
  pack text not null check (pack in ('5', '10')),
  price_usd numeric(10, 2) not null,
  credit_usd numeric(12, 6) not null,
  used_usd numeric(12, 6) not null default 0,
  refunded boolean not null default false,
  created_at timestamptz not null default now()
);
create index topups_user on topups (user_id, created_at);
