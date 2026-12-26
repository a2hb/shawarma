-- An album's sound palette: the description, then one pick per role with the alternatives (projects/palette.ts).
-- Replaces the free-typed sound list, which stays for albums made before it.
alter table song_groups add column palette jsonb not null default '{"description":"","roles":[]}';
