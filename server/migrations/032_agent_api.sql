-- Shawarma for agents: API keys, sign-in for connectors (OAuth 2.1: Claude.ai, ChatGPT), the API's long jobs (make,
-- change, export), and use per key or connection. Only adds tables, columns and indexes, so the release before this
-- one runs unchanged beside it while a new release starts.

-- API keys: only the SHA-256 of the key is kept; the key itself is shown once, when it is made.
create table if not exists api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  name text not null,
  key_hash bytea not null unique,
  last4 text not null,
  scopes text[] not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists api_keys_user on api_keys (user_id);

-- Apps that sign in with OAuth: registered (dynamic client registration, RFC 7591) or described by a client
-- ID metadata document (the client_id is the document's https URL, cached here until expires_at).
create table if not exists oauth_clients (
  client_id text primary key,
  kind text not null check (kind in ('registered', 'metadata')),
  client_name text not null,
  client_uri text,
  redirect_uris text[] not null,
  auth_method text not null default 'none' check (auth_method in ('none', 'client_secret_post', 'client_secret_basic')),
  secret_hash bytea,
  created_at timestamptz not null default now(),
  fetched_at timestamptz,
  expires_at timestamptz
);

-- An authorization waiting for the person's answer on the consent page (a few minutes at most).
create table if not exists oauth_requests (
  id text primary key,
  client_id text not null references oauth_clients on delete cascade,
  params jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- One app a person allowed (the Development page lists and revokes them). Its tokens die with it.
create table if not exists oauth_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  client_id text not null references oauth_clients on delete cascade,
  client_name text not null,
  redirect_host text not null default '',
  scopes text[] not null,
  resource text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists oauth_connections_user on oauth_connections (user_id);

-- Authorization codes (single use, minutes) and tokens: only hashes are kept.
create table if not exists oauth_codes (
  code_hash bytea primary key,
  user_id uuid not null references users on delete cascade,
  client_id text not null references oauth_clients on delete cascade,
  redirect_uri text not null,
  code_challenge text not null,
  scopes text[] not null,
  resource text not null,
  connection_id uuid references oauth_connections on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create table if not exists oauth_tokens (
  token_hash bytea primary key,
  connection_id uuid not null references oauth_connections on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  scopes text[] not null,
  resource text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- a refresh token that was swapped for a new pair (presented again: the connection is revoked)
  used_at timestamptz
);
create index if not exists oauth_tokens_connection on oauth_tokens (connection_id);

-- The API's long operations. The work itself runs from the jobs queue (kind agent_compose), so a release
-- does not lose it; this row is what the caller polls (GET /v1/jobs/:id).
create table if not exists api_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  credential_id uuid,
  kind text not null check (kind in ('make', 'change', 'export')),
  project_id uuid references projects on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  input jsonb not null default '{}',
  result jsonb,
  error text,
  error_code text,
  attempts integer not null default 0,
  render_job_id text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists api_jobs_user on api_jobs (user_id, created_at desc);
-- one AI reply per person at a time, and one export
create unique index if not exists api_jobs_one_compose on api_jobs (user_id) where status in ('queued', 'running') and kind in ('make', 'change');
create unique index if not exists api_jobs_one_export on api_jobs (user_id) where status in ('queued', 'running') and kind = 'export';

-- Use per key or connection and UTC day, for the Developer page (the AI money is in usage_events).
create table if not exists api_usage_days (
  credential_id uuid not null,
  day date not null,
  user_id uuid not null references users on delete cascade,
  requests integer not null default 0,
  composes integer not null default 0,
  writes integer not null default 0,
  exports integer not null default 0,
  primary key (credential_id, day)
);

-- AI spend made through the API names the key or connection it came through.
alter table usage_events add column if not exists api_key_id uuid;
alter table usage_events add column if not exists oauth_connection_id uuid;
create index if not exists usage_events_api_key on usage_events (api_key_id, created_at) where api_key_id is not null;
create index if not exists usage_events_oauth on usage_events (oauth_connection_id, created_at) where oauth_connection_id is not null;
