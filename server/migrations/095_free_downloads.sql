-- Free's 3 MP3 downloads a month (billing/entitlements.ts): one row per version of a track a person downloaded in a
-- calendar month (UTC). Keyed by the inbox's one-way fingerprint (as email_history), so an account made again with the
-- same address, or with a +tag or Gmail dots, goes on with the same count; the app, the API and agents share it.
-- `code_hash`: the same unchanged track again is the same download (`times` says how often, with a limit of its own).
-- Rows are deleted two months after their month. Only adds a table: the release before this one runs unchanged beside it.
create table free_downloads (
  id bigserial primary key,
  email_hash text not null,
  month date not null,
  project_id uuid not null,
  code_hash text not null,
  times integer not null default 1,
  created_at timestamptz not null default now(),
  unique (email_hash, month, project_id, code_hash)
);
