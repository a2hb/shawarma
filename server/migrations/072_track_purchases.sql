-- One payment unlocks the WAV and MP3 download of ONE track, for the account that owns it, for good.
--
-- track_checkouts: one row per checkout this server opened for a track, written before the buyer is sent to the
--   payment provider: which account, which track, and the price the page showed. The paid order names its checkout,
--   so the webhook finds the track here when the order carries no metadata.
-- track_purchases: one row per paid order (the provider's webhook writes it; nothing else can).
--   project_id   the track's id. Not a foreign key on purpose: a track deleted for good keeps its receipt.
--   track_name   the track's name when it was paid for (the receipt still reads well after a rename or a delete)
--   currency     ISO 4217, lower case as the provider sends it ('usd', 'sar')
--   amount       what was paid with tax, in that currency's cents (1900 = SAR 19.00; 575 = $5.00 plus tax)
--   subtotal     the price before tax, in cents, as the order says it (500 = $5.00; 1652 = SAR 19 less its VAT); null
--                when the order named none. The admin's Money tab sums this, as it sums top-ups before tax
--   refunded_at  a full refund or a lost dispute: the download is locked again
--   extra        a second paid order for a track that is already unlocked (two checkouts open at once): it unlocks
--                nothing more; the operator is alerted to refund it
-- At most one order unlocks a track for an account (the partial unique index).
--
-- Only adds two tables: the release before this one runs unchanged beside it.
create table if not exists track_checkouts (
  checkout_id text primary key,
  user_id uuid not null references users on delete cascade,
  project_id uuid not null,
  currency text not null check (currency ~ '^[a-z]{3}$'),
  amount integer not null check (amount > 0),
  created_at timestamptz not null default now()
);
create index if not exists track_checkouts_user on track_checkouts (user_id, created_at);

create table if not exists track_purchases (
  id bigserial primary key,
  user_id uuid not null references users on delete cascade,
  project_id uuid not null,
  track_name text not null default '',
  polar_order_id text not null unique,
  currency text not null check (currency ~ '^[a-z]{3}$'),
  amount integer not null check (amount >= 0),
  subtotal integer check (subtotal >= 0),
  refunded_at timestamptz,
  extra boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists track_purchases_one on track_purchases (user_id, project_id) where refunded_at is null and not extra;
create index if not exists track_purchases_user on track_purchases (user_id, created_at);

-- An offer stopped because a checkout did not charge the price shown (billing/trackPurchase.ts stopTrackOffer): one row
-- per offer ('track'). In the database, so two servers on one database agree, and the operator is alerted
-- once (the row's insert). The owner clears it once the product's price is right (shawarma track-offer on).
create table if not exists offer_stops (
  offer text primary key check (offer in ('track')),
  why text not null default '',
  stopped_at timestamptz not null default now()
);
