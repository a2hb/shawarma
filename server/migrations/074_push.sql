-- Push messages, opt-in only, about two real events: a friend changed your track and sent it back, and your free
-- changes are back (server/src/push).
--
--   push_subscriptions   one row per browser that said yes (per account and device): where the browser's push service
--                        takes messages for it (endpoint), the two keys a message is encrypted with, the browser family
--                        (a word: chrome, safari, firefox, edge, samsung, other), the device's time zone (for the quiet
--                        hours), the session that subscribed (sign-out on that device removes it), when it was made, last
--                        seen by the app, and when a message last went through. Deleted on "Turn off on this device",
--                        sign-out, Sign out everywhere, account deletion (cascade), and when the push service says the
--                        subscription is gone (404/410).
--   users.push_friend / users.push_free   the Settings switch per kind; on by default (the browser's own yes comes first).
--   push_events          what was sent (one row per person, kind and event: the once-only ledger, written BEFORE the
--                        message goes, so two servers in a deploy never both send it), whether it was opened (the tap on
--                        the notification: the only thing recorded about it), and switches turned off. No message text.
--
-- Additive only: two new tables and two columns with a constant default (no table rewrite). The release before this one
-- never reads them and runs unchanged beside it.
create table if not exists push_subscriptions (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  endpoint text not null unique check (char_length(endpoint) between 1 and 1024),
  p256dh text not null check (char_length(p256dh) between 80 and 100),
  auth text not null check (char_length(auth) between 16 and 30),
  ua_family text not null default 'other' check (ua_family in ('chrome', 'safari', 'firefox', 'edge', 'samsung', 'other')),
  time_zone text check (char_length(time_zone) <= 64),
  -- the session that subscribed: its end (sign-out, Sign out everywhere, the expired-sessions sweep) takes the row
  session_hash bytea references sessions(id_hash) on delete cascade,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index if not exists push_subscriptions_user on push_subscriptions (user_id, seen_at desc);
create index if not exists push_subscriptions_session on push_subscriptions (session_hash) where session_hash is not null;

alter table users add column if not exists push_friend boolean not null default true;
alter table users add column if not exists push_free boolean not null default true;

create table if not exists push_events (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  event text not null check (event in ('sent', 'off')),
  -- sent: friend | free; off: friend | free (a Settings switch), device ("Turn off on this device"), gone (the push service)
  kind text not null check (kind in ('friend', 'free', 'device', 'gone')),
  -- sent: what it was about, once (a friend's version id; the Monday's date of the free week)
  ref text check (char_length(ref) <= 80),
  devices integer not null default 0,
  created_at timestamptz not null default now(),
  opened_at timestamptz
);
create unique index if not exists push_events_once on push_events (user_id, kind, ref) where event = 'sent';
create index if not exists push_events_sent on push_events (user_id, created_at) where event = 'sent';
