-- The Terms and Privacy versions (LEGAL_VERSIONS in @shawarma/shared) each person last accepted: null for
-- accounts made before versions existed, so they see the "updated" notice once. Set at sign-up.
-- (Written as 005_account_legal_interval.sql on a branch next to 005_operator_tools.sql; renumbered. The
-- "if not exists" keeps a dev database that already ran it under the old name working.)
alter table users add column if not exists terms_version text;
alter table users add column if not exists privacy_version text;
-- Monthly or yearly Pro (from the Polar product), so the app can say what the next charge will be.
alter table subscriptions add column if not exists billing_interval text check (billing_interval in ('month', 'year'));
