-- Recurring jobs (jobs/recurring.ts): one waiting run per kind. Runs that used all their tries are revived, extra
-- waiting runs (two chains after a retried run) are closed, then a unique index keeps it so.
update jobs set attempts = 0, locked_at = null, run_after = now()
where kind in ('purge_auth', 'purge_trash', 'expire_exports', 'sync_plan', 'operator_hourly')
  and payload = '{}'::jsonb and done_at is null and attempts >= 5;

update jobs j set done_at = now(), locked_at = null, last_error = 'closed by migration 036: a second waiting run of a recurring job'
where j.kind in ('purge_auth', 'purge_trash', 'expire_exports', 'sync_plan', 'operator_hourly')
  and j.payload = '{}'::jsonb and j.done_at is null
  and exists (
    select 1 from jobs k
    where k.kind = j.kind and k.payload = '{}'::jsonb and k.done_at is null
      and (k.run_after, k.id) < (j.run_after, j.id));

create unique index jobs_one_waiting_recurring on jobs (kind)
where done_at is null and payload = '{}'::jsonb
  and kind in ('purge_auth', 'purge_trash', 'expire_exports', 'sync_plan', 'operator_hourly');
