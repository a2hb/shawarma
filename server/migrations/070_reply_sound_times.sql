-- First sound fast: how long a person waited to hear something after a request, and until the reply's change was
-- kept. Sent by the app once per reply that ended with a kept change (POST /api/me/sound-times); the admin view's
-- Week 2 tab shows the medians. Only adds. Two times and three small facts: no text, no track, no device.
--  - new_track: the request made a new track (it had a starter to play), else it changed a track.
--  - first_sound_ms: from the request to the first sound that played because of it (a starter, a step, or the change);
--    null when nothing played (the sound was locked, or the track was not playing).
--  - finished_ms: from the request until the change was kept.
--  - steps: how many steps of the reply were played before the end.
create table if not exists reply_sound_times (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  new_track boolean not null,
  first_sound_ms integer check (first_sound_ms is null or (first_sound_ms >= 0 and first_sound_ms <= 600000)),
  finished_ms integer not null check (finished_ms >= 0 and finished_ms <= 600000),
  steps smallint not null default 0 check (steps >= 0 and steps <= 100),
  created_at timestamptz not null default now()
);
create index if not exists reply_sound_times_time on reply_sound_times (created_at);
create index if not exists reply_sound_times_user on reply_sound_times (user_id, created_at);
