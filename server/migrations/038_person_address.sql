-- One inbox, one account: Gmail ignores dots and +tags and treats googlemail.com as gmail.com, so
-- "first.last@gmail.com", "firstlast+x@gmail.com" and "firstlast@googlemail.com" are one inbox. Sign-in
-- (auth/identity.ts) finds the account by that inbox when no account has the exact address, through this function
-- (the same steps as operator/emailHistory.ts personAddress; a test checks they agree) and its index. users.email
-- stays the address shown. The index is not unique: accounts made before this release may already share an inbox,
-- and the oldest one is used. Only adds a function and an index, so the release before this one runs unchanged
-- beside it.
create or replace function person_address(email text) returns text
language sql immutable parallel safe as $$
  select case
    when position('@' in e) = 0 then e
    when split_part(e, '@', 2) in ('gmail.com', 'googlemail.com')
      then replace(regexp_replace(split_part(e, '@', 1), '^([^+]+)\+.*$', '\1'), '.', '') || '@gmail.com'
    else regexp_replace(split_part(e, '@', 1), '^([^+]+)\+.*$', '\1') || '@' || split_part(e, '@', 2)
  end
  from (select lower(btrim(email)) as e) as x
$$;
create index if not exists users_person_address on users (person_address(email::text));
