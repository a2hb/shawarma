-- One row per occurrence; `fingerprint` groups the same error (its type, its message with numbers and ids taken out,
-- and where it happened). No personal data: the user only as a hash, email addresses replaced with [email], no
-- request bodies. Kept 90 days (the daily purge). Only adds a table, so the release before this one runs unchanged
-- beside it.
create table if not exists error_events (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  -- 'server' (a failed request, a job, a crash) or 'browser' (the app or a public page)
  source text not null check (source in ('server', 'browser')),
  fingerprint text not null,
  type text not null,
  message text not null,
  -- the route pattern (server) or the page's path (browser), never a query string
  place text not null default '',
  -- the first lines of the stack, emails redacted
  stack text not null default '',
  release text not null default '',
  user_hash text,
  request_id text
);
create index if not exists error_events_created on error_events (created_at);
create index if not exists error_events_fingerprint on error_events (fingerprint, created_at);
