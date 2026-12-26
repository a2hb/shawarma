-- The player view: with Show code off the song panel is a player instead of the editor. Null: not chosen yet, so the
-- first sign-in asks. People who signed up before it keep the code.
alter table users add column show_code boolean;
update users set show_code = true;
