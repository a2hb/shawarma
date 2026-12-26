-- share_versions gets:
--  taps        : the friend's taps (muted parts, swapped sounds, tempo) when the version was made by taps, with no AI.
--                The server made `code` from the shared track and these taps itself; null for a typed (AI) change.
--  notified_at : when the maker was told (in the app for now: the line in the track's chat and the dot in My tracks).
--  seen_at     : when the maker first saw it in the track's chat (the dot goes).
--  decision    : the maker's answer: 'mine' (keep mine), 'theirs' (kept as a new version of the maker's track) or
--                'reported' (reported and hidden from the maker). Null: not decided, still on offer.
--  decided_at  : when.
-- Rows made before this migration have all five null: they are on offer to the maker, like new ones.
--
-- Only adds nullable columns and one index: the release before this one runs unchanged beside it.
alter table share_versions add column if not exists taps jsonb;
alter table share_versions add column if not exists notified_at timestamptz;
alter table share_versions add column if not exists seen_at timestamptz;
alter table share_versions add column if not exists decision text;
alter table share_versions add column if not exists decided_at timestamptz;
-- the maker's list: the versions of one share still on offer
create index if not exists share_versions_offer on share_versions (share_id, made_at desc) where decision is null and code is not null;
