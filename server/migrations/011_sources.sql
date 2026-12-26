-- Where people come from: shawarma.example/go/<source> (e.g. /go/tiktok in a TikTok bio) counts a visit per
-- source and day, keeps the source in a 30-day cookie, and a sign-up made with that cookie stores it on the
-- account. Only adds a table and a nullable column, so the release before this one runs unchanged beside it.
create table if not exists source_visits (
  source text not null,
  day date not null,
  visits integer not null default 0,
  primary key (source, day)
);
alter table users add column if not exists signup_source text;
