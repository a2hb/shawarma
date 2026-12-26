-- Their machines make candidates the owner hears in the admin's "Daily track" tab, the same ear gate as the daily
-- track (migration 076); nothing is public before the owner passes it and then presses "Publish page" / "Publish
-- pack".
--
-- machine_tracks   one row per candidate a machine kept (a candidate that failed a check is not stored; its cost is in
--                  usage_events, audience 'machine').
--                  kind     library   made for a page of the list in the repo (studio/shared/src/library.ts)
--                           loop      made for a month's loop pack
--                  target   the page's id, or the pack's month (YYYY-MM)
--                  slot     which of the page's moments / the pack's loops it is (0-based)
--                  state    waiting, passed, rejected (a reason is needed), taken_down (off the site after a report)
--                  One waiting or passed candidate per slot (the unique index): two servers never fill one slot twice.
--                  file_key / file_bytes / seconds / bpm: a loop's WAV in the file store, rendered as it repeats, and
--                  its length.
-- library_pages    one row per page the owner published (or took off again): a page with no row, or with
--                  unpublished_at set, is never served (404, noindex).
-- machine_runs     one row per machine and UTC day: model turns started, what they cost and what turns in flight may
--                  still cost, claimed under the row's lock (two servers never pass the day's number or money).
--
-- New tables only: safe with rows anywhere, and the release before this one never reads them.
create table if not exists machine_tracks (
  id text primary key check (id ~ '^[a-z0-9]{12}$'),
  kind text not null check (kind in ('library', 'loop')),
  target text not null check (char_length(target) between 3 and 60),
  slot integer not null check (slot between 0 and 15),
  request_en text not null,
  request_ar text not null,
  title_en text not null,
  title_ar text not null,
  code text not null,
  shape text not null default '',
  checks jsonb not null default '{}'::jsonb,
  cost_usd numeric(12, 6) not null default 0,
  made_on date not null,
  seconds numeric(8, 3),
  bpm numeric(6, 2),
  file_key text,
  file_bytes bigint,
  state text not null default 'waiting' check (state in ('waiting', 'passed', 'rejected', 'taken_down')),
  reason text check (reason is null or char_length(reason) <= 200),
  decided_by text,
  decided_at timestamptz,
  plays integer not null default 0,
  make_own integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists machine_tracks_one_per_slot on machine_tracks (kind, target, slot) where state in ('waiting', 'passed');
create index if not exists machine_tracks_target on machine_tracks (kind, target, state);
create index if not exists machine_tracks_waiting on machine_tracks (state, created_at);

create table if not exists library_pages (
  page_id text primary key check (page_id ~ '^[a-z0-9-]{3,60}$'),
  published_at timestamptz not null,
  published_by text not null,
  unpublished_at timestamptz,
  unpublished_by text,
  reason text check (reason is null or char_length(reason) <= 200)
);

create table if not exists machine_runs (
  machine text not null check (machine in ('library', 'loop')),
  day date not null,
  attempts integer not null default 0,
  kept integer not null default 0,
  dropped integer not null default 0,
  spent_usd numeric(12, 6) not null default 0,
  held_usd numeric(12, 6) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (machine, day)
);
