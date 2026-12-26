-- One row per email address that has had an account, kept when the account is deleted: a one-way fingerprint of the
-- address (SHA-256 of it trimmed and lower-cased, operator/emailHistory.ts), never the address. A new account with
-- the same address is not sent the welcome email again, and is not promised a second free trial (Polar refuses it).
-- Only adds a table, so the release before this one runs unchanged beside it.
create table if not exists email_history (
  email_hash text primary key,
  welcomed_at timestamptz,
  trial_at timestamptz
);

-- the accounts there are now: welcomed if a welcome email was queued or sent, trialled if a trial started
insert into email_history (email_hash, welcomed_at, trial_at)
select encode(sha256(convert_to(lower(trim(u.email)), 'UTF8')), 'hex'),
       (select min(coalesce(l.sent_at, l.created_at)) from email_log l where l.user_id = u.id and l.kind = 'welcome'),
       coalesce(
         (select min(f.created_at) from funnel_events f where f.user_id = u.id and f.kind = 'trial_started'),
         (select min(s.updated_at) from subscriptions s where s.user_id = u.id and s.trial_end is not null))
from users u
on conflict (email_hash) do nothing;
