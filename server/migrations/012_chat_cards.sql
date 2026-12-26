-- Pictures in the chat (role 'card': what the assistant heard when it listened to the song).
-- Only widens a check, so the release before this one runs unchanged beside it.
alter table chat_entries drop constraint chat_entries_role_check;
alter table chat_entries add constraint chat_entries_role_check check (role in ('user', 'assistant', 'proposal', 'decision', 'card'));
