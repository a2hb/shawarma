-- Sample tokens (auth/sessions.ts sampleTokens): a per-person number signed into each token the app gets for its
-- song runtime. "Sign out everywhere" adds one to it, so every sample link handed out before stops working. Only
-- adds a column, so the release before this one runs unchanged beside it.
alter table users add column if not exists sample_epoch integer not null default 0;
