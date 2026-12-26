-- The game table's player link: one row per open table. The host's browser says what plays and when; the others play
-- it themselves. Nothing personal: no names of scenes, no notes, no account.
--   share_id     a person's own table is played from its share; null: ready tables only
--   host_key, helper_key   SHA-256 of the two secrets; who has the host's sets the state, who has the helper's may tap
--   state        what plays now (server/src/table/room.ts RoomState), so a browser that joins late, or a server that
--                started again, has it
-- Only adds a table: the release before this one runs unchanged beside it.
create table if not exists table_rooms (
  id text primary key,
  share_id text references shares on delete cascade,
  host_key text not null,
  helper_key text not null,
  state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create index if not exists table_rooms_seen on table_rooms (seen_at);

-- A person's own game nights (scenes in order, private notes, themes): only theirs, gone with the account.
create table if not exists table_nights (
  id text not null,
  user_id uuid not null references users on delete cascade,
  doc jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
