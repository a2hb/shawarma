-- History: a version can have the person's own name ("the good drop"), shown after its number (V6).
-- Only adds a column: the release before this one runs unchanged beside it.
alter table versions add column name text;
