-- The week is the same for everyone: it starts on Monday 00:00 UTC (billing/plans.ts freeWeekOf).
--
-- users.free_taste_replies and email_history.taste_replies stay what they were: how many free changes were used.
-- The new columns say WHICH week that count belongs to (the Monday's date, UTC). A count from another week reads
-- as 0 (billing/allowance.ts tasteRepliesUsed); the first free change of a new week sets the count to 1 and the
-- week to that Monday. Nothing is deleted and nothing runs on a timer: the renewal is only in how the count is read.
--
-- At deploy time, on purpose: every row that exists gets the week this migration runs in. So an account that has
-- used its 5 stays at 0 left for the rest of this week, and gets 5 again on the next Monday 00:00 UTC, like
-- everyone else. (Not a fresh 5 at the deploy: the day people get more must be one date, the Monday.) The same for
-- the per-address memory: a deleted and re-made account does not get a fresh 5 inside a week, and does on Monday.
--
-- Only adds columns. The default is not volatile (now() is stable), so Postgres stores it once and does not
-- rewrite the tables; rows inserted later get the week of their insert. The release before this one runs unchanged
-- beside it: it adds to the count and never reads the week, and its rows carry the present week by the default.
alter table users add column if not exists free_taste_week date not null default (date_trunc('week', now() at time zone 'utc'))::date;
alter table email_history add column if not exists taste_week date not null default (date_trunc('week', now() at time zone 'utc'))::date;
