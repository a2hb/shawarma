-- The free replies (migration 008) belong to the person, not the account: email_history keeps how many of them an
-- address has used (still only its fingerprint, never the address), so deleting the account and signing up again
-- with the same address does not bring them back. The app counts the larger of users.free_taste_replies and this.
-- Only adds a column, so the release before this one (which counts on the user row alone) runs unchanged beside it.
alter table email_history add column if not exists taste_replies integer not null default 0;

-- the accounts there are now
insert into email_history (email_hash, taste_replies)
select encode(sha256(convert_to(lower(trim(u.email)), 'UTF8')), 'hex'), max(u.free_taste_replies)
from users u
where u.free_taste_replies > 0
group by 1
on conflict (email_hash) do update set taste_replies = greatest(email_history.taste_replies, excluded.taste_replies);
