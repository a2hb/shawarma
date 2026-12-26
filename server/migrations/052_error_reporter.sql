-- Only adds a column, so the release before this one runs unchanged beside it.
alter table error_events add column if not exists reporter text;
