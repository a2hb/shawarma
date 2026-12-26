-- Arabic: the language a person reads Shawarma in, for what is sent without a request to answer (the welcome,
-- billing and allowance emails). Set when they sign in (from the page they signed in on) and whenever the app's
-- x-ui-lang header differs from it (GET /api/me); i18n/index.ts. Null: not chosen yet, which means English. Only
-- adds a column, so the release before this one runs unchanged beside it.
alter table users add column if not exists lang text check (lang in ('en', 'ar'));
