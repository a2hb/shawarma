-- Counts and short structured values only: no chat text. Only adds.
--  - route_events.issue: why the person seemed unhappy with the last reply, as the router read their message
--    (wrong_result, angry, not_heard, missing_sound, broken, slow, confused); null when not unhappy.
--  - sound_gaps: an instrument or effect someone asked for that the library lacks, logged by the assistant
--    (note_missing_sound) with what it played instead.
--  - user_reports: what someone sent us with "Report this problem" (their words, sent on purpose).
alter table route_events add column if not exists issue text;

create table if not exists sound_gaps (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  user_id uuid references users(id) on delete set null,
  project_id uuid references projects on delete set null,
  sound text not null,
  kind text not null default 'sound' check (kind in ('sound', 'effect')),
  used_instead text not null default ''
);
create index if not exists sound_gaps_time on sound_gaps (created_at);

create table if not exists user_reports (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  -- their own words: deleted with the account
  user_id uuid references users(id) on delete cascade,
  page text not null default '',
  text text not null
);
create index if not exists user_reports_time on user_reports (created_at);
