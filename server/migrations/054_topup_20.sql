-- Top-ups (billing/topups.ts): the packs sold become $10 and $20; the old $5 pack stays allowed for rows already
-- recorded. Only widens the check: the release before this one runs unchanged beside it.
alter table topups drop constraint topups_pack_check;
alter table topups add constraint topups_pack_check check (pack in ('5', '10', '20'));
