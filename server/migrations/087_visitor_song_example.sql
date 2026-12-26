-- "Change this beat by asking" on the Learn pages: a visitor's free change of one of the site's own examples is a
-- visitor_songs row like any other track made before signing up, so keeping it, its address and its 90 days are the
-- same. `example`: which example it started from (its key in the build's list, demo/exampleChange.ts); null: a track
-- the visitor asked for. One row per phone and example. Only adds a nullable column: the release before this one
-- runs unchanged beside it.
alter table visitor_songs add column if not exists example text;
create unique index if not exists visitor_songs_example on visitor_songs (visitor_id, example) where example is not null;
