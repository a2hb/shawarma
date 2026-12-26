-- Song export (WAV and MP3) moves to Pro and its trial; the video for TikTok and sharing stay free. Accounts made
-- before this release keep exporting on Free as they always could: they are marked here, once, and new accounts
-- start without it. Only adds a column, so the release before this one runs unchanged beside it.
alter table users add column if not exists keeps_free_export boolean not null default false;
update users set keeps_free_export = true;
