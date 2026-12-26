-- An album's colour: one of the six track colours (1-6), shown as a dot by its name and its songs; null for none.
alter table song_groups add column color smallint check (color between 1 and 6);
