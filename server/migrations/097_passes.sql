-- The Game pass and the Season pass (billing/passes.ts): two one-time payments, OFF and hidden until the owner has
-- their Polar products and turns the one setting on (Admin, Settings: Passes). Only adds: the release before this
-- one runs unchanged beside it, and both tables stay empty while the passes are off.
--
-- pass_purchases  one row per paid order (only the payment provider's signed webhook writes it).
--   kind         'game' (one game, up to 12 tracks with every file, for good) or 'season' (6 months)
--   expires_at   the season's end; null for a game pass, which does not end
--   refunded_at  a full refund or a lost dispute: the pass opens nothing any more
-- pass_tracks     the tracks a game pass covers: a track takes its place when its first file is downloaded, and keeps it.
--   project_id   not a foreign key on purpose: a track deleted for good has still used its place
create table if not exists pass_purchases (
  id bigserial primary key,
  user_id uuid not null references users on delete cascade,
  kind text not null check (kind in ('game', 'season')),
  polar_order_id text not null unique,
  currency text not null check (currency ~ '^[a-z]{3}$'),
  amount integer not null check (amount >= 0),
  subtotal integer check (subtotal >= 0),
  expires_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists pass_purchases_user on pass_purchases (user_id, created_at);

create table if not exists pass_tracks (
  pass_id bigint not null references pass_purchases on delete cascade,
  project_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (pass_id, project_id)
);

-- A pass's changes are bought credit, kept and spent as a top-up's is (billing/topups.ts); a season's ends with it.
alter table topups drop constraint if exists topups_pack_check;
alter table topups add constraint topups_pack_check check (pack in ('5', '10', '20', 'game', 'season'));
alter table topups add column if not exists expires_at timestamptz;

-- A pass stops being offered, as one track does, when a checkout does not charge the price shown.
alter table offer_stops drop constraint if exists offer_stops_offer_check;
alter table offer_stops add constraint offer_stops_offer_check check (offer in ('track', 'pass'));
