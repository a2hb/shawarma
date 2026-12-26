-- The operator's email is sent by the server, after its own checks. A row the server took for sending ('sending') carries a lease: when the process died between the take and the result, the
-- next send takes the row again after the lease ends, with the same Resend idempotency keys (never a second email).
-- claimed_at stays the time of the first take, so a take older than Resend's idempotency window is marked failed
-- with an alert, never sent again blind. Only adds a column, so the release before this one runs unchanged beside
-- it.

alter table operator_mail add column if not exists lease_until timestamptz;
create index if not exists operator_mail_sending on operator_mail (lease_until) where status = 'sending';
