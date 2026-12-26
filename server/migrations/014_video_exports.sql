-- Clip exports ("Video for TikTok"): an export can be an MP4. Only widens a check, so the release before this one
-- runs unchanged beside it (it lists WAV/MP3 files only).
alter table exports drop constraint exports_kind_check;
alter table exports add constraint exports_kind_check check (kind in ('wav', 'mp3', 'small', 'mp4'));
