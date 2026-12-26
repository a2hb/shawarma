-- Shared songs: a public page per song at /s/<id> that anyone can play, and "Remix in Shawarma" that copies the song
-- into the visitor's account. One row per project; stopping keeps the row (and its id) so sharing again brings the
-- same link back. The page plays `code`, a snapshot taken when the song was shared or last updated, never the
-- project's live code. Only adds a column and tables: the release before this one runs unchanged beside it.
alter table users add column nickname text;

create table shares (
  id text primary key,
  project_id uuid not null unique references projects on delete cascade,
  owner_id uuid not null references users on delete cascade,
  name text not null,
  code text not null,
  remix boolean not null default true,
  plays integer not null default 0,
  remixes integer not null default 0,
  reports integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  stopped_at timestamptz,
  taken_down_at timestamptz,
  taken_down_by text
);
create index shares_owner on shares (owner_id);
create index shares_created on shares (created_at);

create table share_reports (
  id bigserial primary key,
  share_id text not null references shares on delete cascade,
  reason text not null,
  created_at timestamptz not null default now()
);
create index share_reports_share on share_reports (share_id, id);
