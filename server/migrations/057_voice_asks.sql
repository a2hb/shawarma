-- Asks for a singing voice or sung words. One row per chat request that asks for it: what kind of ask (a short
-- category from operator/voiceAsks.ts) and how the reply ended (outcome, filled when the turn is over). No chat
-- text. chat_entry_id is the request it was read from (no foreign key: the count stays when the track is deleted).
-- Only adds.
create table if not exists voice_asks (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid references projects on delete set null,
  chat_entry_id bigint unique,
  kind text not null check (kind in ('sung_words', 'rap', 'humming', 'singing', 'voice')),
  outcome text check (outcome in ('change', 'words', 'cut', 'none')),
  -- the library sound the assistant logged as played in its place (sound_gaps.used_instead), '' for none
  used_instead text not null default '',
  created_at timestamptz not null
);
create index if not exists voice_asks_user on voice_asks (user_id, created_at);
create index if not exists voice_asks_time on voice_asks (created_at);
