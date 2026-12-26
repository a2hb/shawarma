-- The game files (render/gamePack.ts) are a second kind of pack beside the parts pack: same table, same queue worker,
-- same caps. A pack from before this has kind 'parts'. Only adds a column: the release before this one runs unchanged
-- beside it (it never asks for 'game_pack' jobs).
alter table part_packs add column if not exists kind text not null default 'parts' check (kind in ('parts', 'game'));
