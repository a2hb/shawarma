-- Shawarma platform schema.
create extension if not exists vector;
create extension if not exists pg_trgm;
create extension if not exists citext;

-- people
create table users (
  id uuid primary key default gen_random_uuid(),
  email citext unique not null,
  name text,
  avatar_url text,
  google_sub text unique,                       -- null for the local-mode owner
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create table sessions (
  id_hash bytea primary key,                    -- sha256 of the cookie value
  user_id uuid not null references users on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  user_agent text,
  ip inet
);
create index sessions_user on sessions (user_id);

-- songs
create table projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users on delete cascade,
  slug text not null,
  name text not null,
  code text not null,
  code_rev integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  trashed_at timestamptz,
  unique (owner_id, slug)
);
create table versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  seq integer not null,
  code text not null,
  source text not null check (source in ('manual', 'ai', 'import', 'restore')),
  message text not null default '',
  proposal_id text,
  created_at timestamptz not null default now(),
  unique (project_id, seq)
);
create table chat_entries (
  id bigserial primary key,
  project_id uuid not null references projects on delete cascade,
  role text not null check (role in ('user', 'assistant', 'proposal', 'decision')),
  body jsonb not null,
  created_at timestamptz not null default now()
);
create index chat_entries_project on chat_entries (project_id, id);
create table model_histories (
  project_id uuid primary key references projects on delete cascade,
  body jsonb not null,
  updated_at timestamptz not null default now()
);

-- audio files (bytes in the file store under key)
create table samples (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  sound_name text not null,
  file_name text not null,
  key text not null,
  bytes integer not null,
  mime text not null,
  created_at timestamptz not null default now(),
  unique (project_id, sound_name, file_name)
);
create table exports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  stem text not null,
  kind text not null check (kind in ('wav', 'mp3', 'small')),
  key text not null,
  bytes bigint not null,
  duration_sec double precision,
  created_at timestamptz not null default now(),
  unique (project_id, stem, kind)
);

-- money
create table usage_events (
  id bigserial primary key,
  user_id uuid not null references users on delete cascade,
  project_id uuid references projects on delete set null,
  model text not null,
  input_tokens integer not null,
  output_tokens integer not null,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  cost_usd numeric(12, 6) not null,
  created_at timestamptz not null default now()
);
create index usage_events_user_time on usage_events (user_id, created_at);
create index usage_events_time on usage_events (created_at);
create table subscriptions (
  user_id uuid primary key references users on delete cascade,
  polar_customer_id text unique,
  polar_subscription_id text,
  plan text not null default 'free',
  status text not null default 'none',
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz not null default now()
);
create table webhook_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error text
);

-- example search
create table search_chunks (
  id bigserial primary key,
  scope text not null check (scope in ('public', 'private')),
  owner_id uuid references users on delete cascade,
  kind text not null check (kind in ('doc', 'function', 'example', 'song', 'edit')),
  source_ref text not null,
  title text not null,
  content text not null,
  features jsonb not null default '{}',
  content_hash bytea not null,
  embedding vector(768),
  tsv tsvector generated always as (to_tsvector('simple', title || ' ' || content)) stored,
  created_at timestamptz not null default now(),
  check ((scope = 'public') = (owner_id is null))
);
create unique index search_chunks_source on search_chunks (scope, coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), source_ref);
create index search_chunks_embedding on search_chunks using hnsw (embedding vector_cosine_ops);
create index search_chunks_tsv on search_chunks using gin (tsv);
create index search_chunks_sounds on search_chunks using gin ((features -> 'sounds'));

-- background work
create table jobs (
  id bigserial primary key,
  kind text not null,
  payload jsonb not null,
  run_after timestamptz not null default now(),
  attempts integer not null default 0,
  locked_at timestamptz,
  done_at timestamptz,
  last_error text
);
create index jobs_ready on jobs (run_after) where done_at is null;

-- rate limits (fixed windows)
create table rate_limits (
  key text not null,
  window_start timestamptz not null,
  count integer not null default 0,
  primary key (key, window_start)
);
