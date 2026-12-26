-- A NAMED TEST: free Pro given by hand to a small group, with an end date that is told on day 1 and an ask on the
-- end day (operator/namedTests.ts).
--
--   tests          one row per test: the name people see, its length in days and its end. The end is set once, when
--                  the test is made; nothing in the product changes it afterwards (a test cannot extend itself).
--   test_members   who is in a test, and what each person did at its end: saw the ask, tapped Keep Pro, tapped Go back
--                  to Free. removed_at: the owner took the person out (their grant ended at that moment).
--   test_invites   an address added before it has an account: it joins the test at its first sign-in.
--   plan_overrides.test_id   the link from a free-Pro grant to its test. Null: a plain grant, as before.
--   comeback_mail.kind       learns `test_end`: the test's last-day mail uses the come-back mails' ledger (one row per
--                  account and kind, written before the mail is made) and their daily room.
--
-- Additive: new tables, one nullable column, one check replaced by the same check plus one word. Every row that exists
-- passes the new check, and the release before this one writes only the old words, so it runs unchanged beside this.
create table if not exists tests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  days integer not null check (days between 1 and 60),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_by citext not null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create table if not exists test_members (
  test_id uuid not null references tests on delete cascade,
  user_id uuid not null references users on delete cascade,
  added_by citext not null,
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  ask_seen_at timestamptz,
  keep_pro_at timestamptz,
  back_to_free_at timestamptz,
  primary key (test_id, user_id)
);
create index if not exists test_members_user on test_members (user_id);
create table if not exists test_invites (
  test_id uuid not null references tests on delete cascade,
  email citext not null,
  added_by citext not null,
  created_at timestamptz not null default now(),
  primary key (test_id, email)
);
create index if not exists test_invites_email on test_invites (email);
alter table plan_overrides add column if not exists test_id uuid references tests on delete set null;
alter table comeback_mail drop constraint if exists comeback_mail_kind_check;
-- (the weekly mail's kinds, `weekly:<the Monday's date>` from migration 064, stay allowed: this check is 064's plus one word)
alter table comeback_mail add constraint comeback_mail_kind_check
  check (kind in ('day1', 'day3', 'day7', 'test_end') or kind ~ '^weekly:[0-9]{4}-[0-9]{2}-[0-9]{2}$');
