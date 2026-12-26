-- email_history is now keyed by the inbox an address delivers to (operator/emailHistory.ts personAddress): without a
-- +tag, and for Gmail without dots, so variants of one address share the free replies and the trial. The rows of
-- today's accounts are copied onto the new key, merged when two accounts share an inbox. Rows of deleted accounts
-- can't be moved (only their hash is kept); for an address without a +tag or Gmail dots the key is unchanged. Only
-- adds rows, so the release before this one runs unchanged beside it. least skips nulls.
insert into email_history (email_hash, welcomed_at, trial_at, taste_replies)
select n.key, min(h.welcomed_at), min(h.trial_at), max(h.taste_replies)
from users u
  join email_history h on h.email_hash = encode(sha256(convert_to(lower(trim(u.email)), 'UTF8')), 'hex')
  cross join lateral (
    select encode(sha256(convert_to(case when split_part(lower(trim(u.email)), '@', 2) in ('gmail.com', 'googlemail.com')
        then replace(regexp_replace(split_part(lower(trim(u.email)), '@', 1), '^([^+]+)\+.*$', '\1'), '.', '') || '@gmail.com'
        else regexp_replace(split_part(lower(trim(u.email)), '@', 1), '^([^+]+)\+.*$', '\1') || '@' || split_part(lower(trim(u.email)), '@', 2) end,
      'UTF8')), 'hex') as key
  ) n
group by n.key
on conflict (email_hash) do update set
  welcomed_at = least(email_history.welcomed_at, excluded.welcomed_at),
  trial_at = least(email_history.trial_at, excluded.trial_at),
  taste_replies = greatest(email_history.taste_replies, excluded.taste_replies);
