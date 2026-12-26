-- The line is never the maker's own words: it is made from these two fixed values (the lists are in
-- studio/shared/src/someone.ts), checked by the server's route and, as a second guard, here. for_occasion: birthday
-- | graduation | eid | friend
--   for_relation: friend | mum | dad | sister | brother | family   (who it is for, never a name)
-- Both are set or both are null (no line). Every present share stays null: nothing changes for them.
--
-- Only adds two nullable columns and their checks: the release before this one runs unchanged beside it (its
-- `select s.*` and its inserts do not name them).
alter table shares add column if not exists for_occasion text check (for_occasion in ('birthday', 'graduation', 'eid', 'friend'));
alter table shares add column if not exists for_relation text check (for_relation in ('friend', 'mum', 'dad', 'sister', 'brother', 'family'));
alter table shares drop constraint if exists shares_for_pair;
alter table shares add constraint shares_for_pair check ((for_occasion is null) = (for_relation is null));
