-- visitor_songs.feel: when the request of a track made before signing up named an artist, a band, a known track, a
-- film or a game, the five plain lines the reply aimed for ({tempo, groove, key, sounds, mood}; ai/feel.ts took the
-- names out), so the home page can show the card again after a reload. Null for every other track, and for every
-- track that exists.
--
-- Only adds one column with no default: no table rewrite, and the release before this one runs unchanged beside it.
alter table visitor_songs add column if not exists feel jsonb;
