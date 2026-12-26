-- Server-side renders (render/index.ts): a saved song version made into an MP3 or WAV by the render worker
-- (studio/render-service), with no browser of the person's. One row per request; the work itself is a job in
-- the jobs table (kind 'render'), so a deploy never loses it. Only adds.
create table if not exists renders (
  id text primary key,
  owner_id uuid not null references users(id) on delete cascade,
  project_id uuid not null references projects on delete cascade,
  version_id text not null,
  -- the version's code when it was asked for (a later version, or the version list being trimmed, changes nothing)
  code text not null,
  format text not null check (format in ('mp3', 'wav')),
  max_seconds real not null check (max_seconds > 0),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  job_id bigint,
  attempts integer not null default 0,
  -- what went wrong, in words for the person (failed), or the last try's error (queued again)
  error text,
  -- the finished file in the project's exports folder (same name rules and download route as app exports)
  file text,
  seconds real,
  bytes bigint,
  truncated boolean not null default false,
  render_ms integer,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists renders_owner on renders (owner_id, created_at desc);
create index if not exists renders_open on renders (created_at) where status in ('queued', 'running');
