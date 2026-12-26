-- Sign-in by an emailed code (auth/emailCode.ts), for people who can't use Google (TikTok's and Instagram's
-- own browsers, no Google account). A code lives 10 minutes, works once and allows 5 wrong tries. Neither the
-- code nor the address is stored: the address as its fingerprint (operator/emailHistory.ts), the code as an
-- HMAC of the address and the code with SESSION_SECRET. Rows are purged a day after they expire.
--
-- email_log learns rows without an account: a code goes out before there is one (the address is new). Only adds a
-- table and relaxes a constraint, so the release before this one runs unchanged beside it.
create table if not exists sign_in_codes (
  id bigserial primary key,
  email_hash text not null,
  code_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz
);
create index if not exists sign_in_codes_email on sign_in_codes (email_hash, created_at desc);

alter table email_log alter column user_id drop not null;
