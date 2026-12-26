-- Pinned tracks: shown first in the sidebar, newest pin first.
alter table projects add column pinned_at timestamptz;
