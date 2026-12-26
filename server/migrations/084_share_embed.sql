-- The embed player: a shared track on other sites, at /embed/<id>, playing a rendered MP3 of the shared version (not
-- the live runtime), and a count of how a shared track is seen and played, per day.
--   share_audio   one row per share: the render of the shared code at `version` (shares.updated_at when it was asked
--                 for). A new share or an update asks again (render/shareAudio.ts); the file lives in
--                 CACHE_DIR/share-audio. `peaks`: the waveform the player draws (numbers 0..1).
--   share_events  per share, kind and UTC day, a count: the page's lookup (view), a counted play (play), the embed
--                 page served (embed_view), a counted play in the embed (embed_play), the embed code copied (copy).
-- Only adds tables: the release before this one runs unchanged beside it.
create table if not exists share_audio (
  share_id text primary key references shares on delete cascade,
  version timestamptz not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  file text,
  seconds real,
  bytes bigint,
  peaks jsonb,
  error text,
  render_ms integer,
  updated_at timestamptz not null default now()
);

create table if not exists share_events (
  share_id text not null references shares on delete cascade,
  kind text not null check (kind in ('view', 'play', 'embed_view', 'embed_play', 'copy')),
  day date not null,
  count integer not null default 0,
  primary key (share_id, kind, day)
);
create index if not exists share_events_day on share_events (day);
