-- A machine makes candidate tracks once a day; nothing is public until the owner passes one in the admin's "Daily
-- track" tab; a passed track is the public daily track of one day (/daily/<date>).
--
-- daily_tracks       one row per candidate the machine kept (a candidate that failed a check is not stored; its cost
--                    is in usage_events). A machine track has NO owner account: it is stored here, apart from
--                    projects, and never gets a person's default name.
--                    state   waiting   made, in the owner's queue, not public
--                            passed    the owner passed it; `day` is its public day (one track a day: unique)
--                            rejected  the owner rejected it, with a reason (never public)
--                            taken_down  passed, then taken off the site by the owner (a report); `day` stays, so no
--                                      other track takes a day that was already public
--                    request_id  the request of the list in the repo (studio/shared/src/dailyRequests.ts) it was made
--                            from; request_en/ar and title_en/ar are copied, so a later change of the list never
--                            changes a page that was public
--                    checks  the machine's check results (what the ear gate shows)
--                    shape   the cheap near-duplicate key: the code's words without numbers, comments and spaces
--                    plays, make_own, reports: counted like a shared track's (once per visitor a day)
-- daily_track_runs   one row per UTC day the machine ran: `attempts` model turns started (at most the day's number),
--                    `spent_usd` what they cost, `held_usd` what turns in flight may still cost. A turn is claimed by
--                    one update under the row's lock, so two servers together never pass the day's number or money.
--
-- New tables only: safe with rows anywhere, and the release before this one never reads them.
create table if not exists daily_tracks (
  id text primary key check (id ~ '^[a-z0-9]{12}$'),
  request_id text not null,
  request_en text not null,
  request_ar text not null,
  title_en text not null,
  title_ar text not null,
  code text not null,
  shape text not null default '',
  checks jsonb not null default '{}'::jsonb,
  cost_usd numeric(12, 6) not null default 0,
  made_on date not null,
  state text not null default 'waiting' check (state in ('waiting', 'passed', 'rejected', 'taken_down')),
  day date unique,
  reason text check (reason is null or char_length(reason) <= 200),
  decided_by text,
  decided_at timestamptz,
  plays integer not null default 0,
  make_own integer not null default 0,
  reports integer not null default 0,
  created_at timestamptz not null default now(),
  check ((state in ('passed', 'taken_down')) = (day is not null))
);
create index if not exists daily_tracks_state on daily_tracks (state, created_at);

create table if not exists daily_track_runs (
  day date primary key,
  attempts integer not null default 0,
  kept integer not null default 0,
  dropped integer not null default 0,
  spent_usd numeric(12, 6) not null default 0,
  held_usd numeric(12, 6) not null default 0,
  note text,
  updated_at timestamptz not null default now()
);
