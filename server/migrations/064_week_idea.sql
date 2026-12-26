-- week_ideas the idea the owner wrote for a week (the admin area). `week` is the Monday's date, UTC (the free
-- changes' week). A week with no row takes the next idea of the list in the repo (studio/shared/src/weekIdea.ts). No
-- AI writes an idea. week_tracks the track a person made from a week's idea: one per person and week. The app shows
-- it as "Your track for this week" in the chip's place; the admin counts the rows. Its kind is `weekly:<the Monday's
-- date>`: the table's unique key (user_id, kind) then allows one weekly mail per person and week, and stays exactly
-- what the release before this one inserts against (`on conflict (user_id, kind)`), so that release runs unchanged
-- beside this one. link2_id: the mail's second sign-in link ("play it"; link_id is the button's). news: the one line
-- of news the mail carried (a sound the person asked for, now in the library), so no later mail says it again.
--
-- Adds two tables and two columns, and widens one check. Safe with rows in the table: every row there has one of
-- the three old kinds, which the new check allows.
create table if not exists week_ideas (
  week date primary key,
  en text not null check (char_length(en) between 1 and 60),
  ar text not null check (char_length(ar) between 1 and 60),
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists week_tracks (
  user_id uuid not null references users on delete cascade,
  week date not null,
  project_id uuid not null references projects on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, week)
);
create index if not exists week_tracks_week on week_tracks (week);
create index if not exists week_tracks_project on week_tracks (project_id);

alter table comeback_mail add column if not exists link2_id bigint;
alter table comeback_mail add column if not exists news text;
create index if not exists comeback_mail_link2 on comeback_mail (link2_id) where link2_id is not null;
alter table comeback_mail drop constraint if exists comeback_mail_kind_check;
alter table comeback_mail add constraint comeback_mail_kind_check
  check (kind in ('day1', 'day3', 'day7') or kind ~ '^weekly:[0-9]{4}-[0-9]{2}-[0-9]{2}$');
