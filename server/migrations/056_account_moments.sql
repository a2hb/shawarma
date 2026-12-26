-- The Week 2 table: the few moments of an account that nothing recorded before. Only adds.
--  - first_sound: the person heard a track play in the app for the first time (once per account; sent by the app).
--  - limit_reached: a reply used the last free change (written by the server when it counts the free reply).
--  - limit_shown: the app put the upgrade card in place of the chat box (sent by the app).
--  - upgrade_tapped: the person opened the upgrade dialog (sent by the app).
-- A kind and a time, nothing else: no text, no page, no device.
create table if not exists account_moments (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('first_sound', 'limit_reached', 'limit_shown', 'upgrade_tapped')),
  created_at timestamptz not null default now()
);
create index if not exists account_moments_user on account_moments (user_id, kind, created_at);
create unique index if not exists account_moments_first_sound on account_moments (user_id) where kind = 'first_sound';
-- limit_shown and upgrade_tapped: one row per account per UTC day, whatever arrives at the same moment (two tabs,
-- a double tap): recordMoment's insert is "on conflict do nothing", so the second is dropped without an error.
create unique index if not exists account_moments_once_a_day on account_moments (user_id, kind, ((created_at at time zone 'utc')::date))
  where kind in ('limit_shown', 'upgrade_tapped');

-- One row: when this logging started (the time this migration ran: weeks that ended before it show "not logged"),
-- and how far the chat has been read for asks for a voice (migration 057, operator/voiceAsks.ts).
create table if not exists week2_state (
  one boolean primary key default true check (one),
  logging_since timestamptz not null default now(),
  chat_scanned_id bigint not null default 0
);
insert into week2_state (one) values (true) on conflict do nothing;
