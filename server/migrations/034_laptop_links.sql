-- "Send to my laptop" (auth/laptopLink.ts): a phone sends a one-time sign-in link to an address, and the laptop
-- that opens it is signed in with the song open. A link works for 7 days, once. Only an HMAC of the link's secret
-- is stored (SESSION_SECRET), never the secret itself. The address is kept as typed, because the account is made
-- only when the link is opened (a typo makes no account); rows are purged a day after they expire, with the
-- sign-in codes (the daily purge_auth job).
--
-- A link opens one of two things: a song made before signing up (try_id, visitor_songs) or a song of the account
-- that sent it (project_id, from the phone app's Share tab). Only adds a table and a column, so the release before
-- this one runs unchanged beside it.
create table if not exists laptop_links (
  id bigserial primary key,
  token_hash text not null unique,
  email text not null,
  email_hash text not null,
  try_id text,
  project_id text,
  -- the song's name for the email's subject (the visitor's request, or the project's name)
  title text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  check ((try_id is null) <> (project_id is null))
);
create index if not exists laptop_links_expires on laptop_links (expires_at);

-- The project a kept song became (demo/tryRoutes.ts markKept): the same person keeping it again (the laptop's link,
-- then "Keep it here instead" on the phone with the same address) opens that project instead of making a copy.
alter table visitor_songs add column if not exists kept_project text;
