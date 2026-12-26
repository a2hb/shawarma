-- How each chat turn went, next to the model it was given (measurement only): whether the first check of the turn
-- passed, how many rounds came after a failing check, how many rounds called tools, and the turn's time. Null for
-- turns from before this, and for a turn that ended before it could be recorded.
alter table route_events
  add column first_check_ok boolean,
  add column fix_rounds smallint,
  add column tool_rounds smallint,
  add column turn_ms integer;
