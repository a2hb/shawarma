-- The maker's track is never touched: the friend's version is a row here, beside the share.
--
-- share_versions: one row per visitor (the signed `sh_visitor` cookie) per shared track; the unique pair is what makes
-- "one free change per visitor per shared track" hold across tabs, reloads and two servers. `tries` counts the model
-- turns started for it (a failed change may be tried once more), `code` is written once when the change is made (null
-- until then), `base_code` and `base_updated_at` are the shared track the change was made from (the maker may update
-- the share later), `request` what the friend typed or the words of the chip (`chip`), `user_id` the friend's account
-- when they were signed in. Rows go with the share (cascade); "Stop sharing" deletes them (shares/shares.ts).
-- `taken_down_at`: an operator took this one version down (the maker's track stays).
--
-- share_reports.version_id: the friend's version a report is about (null: the maker's track). No foreign key: the
-- report is kept when the version goes.
--
-- Only adds a table and a nullable column: the release before this one runs unchanged beside it.
create table if not exists share_versions (
  id text primary key,
  share_id text not null references shares on delete cascade,
  visitor_id text not null,
  user_id uuid references users on delete set null,
  request text not null,
  chip text,
  code text,
  base_code text not null,
  base_updated_at timestamptz not null,
  tries integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  reports integer not null default 0,
  created_at timestamptz not null default now(),
  made_at timestamptz,
  taken_down_at timestamptz,
  taken_down_by text,
  unique (share_id, visitor_id)
);
create index if not exists share_versions_made on share_versions (share_id, made_at desc);

alter table share_reports add column if not exists version_id text;
