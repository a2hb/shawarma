-- A game table board given to another game master by a link (/table/b/<id>; server/src/table/boards.ts): a copy of the
-- night as it was when it was shared. Until now the link held the board itself, so it could be neither taken back nor
-- reported.
--   doc         what they get: the name, the scenes, their ambience and effects, the themes. Never the private notes, the
--               folder, or who made it
--   owner_id    the account it was made with; null: made without one, and then
--   key_hash    SHA-256 of the secret that browser keeps, which is what may change or remove it
--   night_id    the night it came from, in its owner's list: one link for each night
--   print       a fingerprint of the words and scenes: a board that was taken down cannot be shared again under a new link
--   opened_at   a board made without an account goes when nobody opened it for 180 days
-- Removing a link deletes its row. Only adds tables: the release before this one runs unchanged beside it.
create table if not exists table_boards (
  id text primary key,
  owner_id uuid references users on delete cascade,
  key_hash text,
  night_id text not null,
  doc jsonb not null,
  print text not null,
  copies integer not null default 0,
  reports integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  opened_at timestamptz not null default now(),
  taken_down_at timestamptz,
  taken_down_by citext,
  check (owner_id is not null or key_hash is not null)
);
create unique index if not exists table_boards_night on table_boards (owner_id, night_id) where owner_id is not null;
create index if not exists table_boards_opened on table_boards (opened_at) where owner_id is null;
create index if not exists table_boards_down on table_boards (print) where taken_down_at is not null;

create table if not exists table_board_reports (
  id bigserial primary key,
  board_id text not null references table_boards on delete cascade,
  reason text not null,
  created_at timestamptz not null default now()
);
create index if not exists table_board_reports_board on table_board_reports (board_id, id desc);
