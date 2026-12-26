-- The parts pack (render/partsPack.ts): one zip per track with each part as its own WAV, the whole track, a MIDI
-- file, a loop file and the credits. One row per pack asked for; the work is a chain of jobs in the jobs table (kind
-- 'parts_pack', one file of the pack per run), so a deploy never loses it. The finished zip is an export file like
-- the others (the project's exports folder, the exports table, the plan's storage). Only adds a table and widens a
-- check: the release before this one runs unchanged beside it (it lists WAV, MP3 and MP4 files only, and never asks
-- for 'parts_pack' jobs).
create table if not exists part_packs (
  id text primary key,
  owner_id uuid not null references users(id) on delete cascade,
  project_id uuid not null references projects on delete cascade,
  version_id text not null,
  -- the version's code when the pack was asked for (a later version changes nothing)
  code text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  -- the run that comes next (0: the whole track; then one per part; then the loop file; then the zip), of `steps`
  step integer not null default 0,
  steps integer not null,
  -- what the pack will hold (its files and the parts' codes), and what the runs so far learned (length, loudness)
  plan jsonb not null,
  state jsonb not null default '{}'::jsonb,
  -- what went wrong, in words for the person, and its code for the app (failed)
  error text,
  error_code text,
  -- the finished zip in the project's exports folder, and what is in it
  file text,
  bytes bigint,
  manifest jsonb,
  make_ms integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists part_packs_owner on part_packs (owner_id, created_at desc);
create index if not exists part_packs_project on part_packs (project_id, created_at desc);
create index if not exists part_packs_open on part_packs (updated_at) where status in ('queued', 'running');

alter table exports drop constraint exports_kind_check;
alter table exports add constraint exports_kind_check check (kind in ('wav', 'mp3', 'small', 'mp4', 'zip'));
