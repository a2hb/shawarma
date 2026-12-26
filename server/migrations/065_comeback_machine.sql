-- 1. usage_events.audience learns one more kind, `machine`: AI money the product spends by itself, for nobody's
--    request (today: the day-3 mail's new version of a track). Until now it was booked as `visitor` and ate the
--    visitors' daily budget. The check is replaced by the same list plus the new word; every row that exists passes
--    it, and the release before this one writes only the old words, so it runs unchanged beside this.
-- 2. comeback_mail_alerts: what the machine has already told the operator, one row per thing (the switch on with no
--   way to hear of bounces: `no_webhook_secret`). A row is written when the alert goes and removed when the thing is
--   over, so an alert goes once per pause, from whichever server sees it first, not every hour.
--
-- (Numbers 062 to 064 are another task's.)
alter table usage_events drop constraint if exists usage_events_audience_check;
alter table usage_events add constraint usage_events_audience_check check (audience in ('paid', 'comp', 'trial', 'free', 'visitor', 'machine'));
create table if not exists comeback_mail_alerts (
  key text primary key,
  why text not null default '',
  alerted_at timestamptz not null default now()
);
