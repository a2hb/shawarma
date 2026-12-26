-- Its loops are machine_tracks of kind 'loop' (migration 079); a pack is public only when all 8 loops passed the
-- owner's ear and the owner pressed "Publish pack" in the admin, after answering the one checklist line
-- (loop_pack_terms).
--
-- loop_packs        one row per published month: the zip made once at publish time (file_key in the file store), its
--                   size and file count, and the downloads (counted once per visitor a day: the stop rule's number).
-- loop_pack_terms   the owner's one answer before the first pack: may loops be given free to everyone, and does he want
--                   "do not sell the loops alone as a pack" as a rule. One row (id 1). Shown only in the admin; the
--                   public page shows only words the Terms already have.
--
-- New tables only: safe with rows anywhere, and the release before this one never reads them.
create table if not exists loop_packs (
  month text primary key check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  theme text not null,
  published_at timestamptz not null,
  published_by text not null,
  file_key text not null,
  zip_bytes bigint not null,
  files integer not null,
  downloads integer not null default 0,
  unpublished_at timestamptz,
  unpublished_by text,
  -- why the owner took the pack off ("Take the pack off" needs one line, as a library page's)
  reason text check (reason is null or char_length(reason) <= 200)
);
-- a database that ran this file before the reason was added: the same column
alter table loop_packs add column if not exists reason text check (reason is null or char_length(reason) <= 200);

create table if not exists loop_pack_terms (
  id integer primary key check (id = 1),
  free_to_everyone boolean not null,
  no_resale_rule boolean not null,
  answered_by text not null,
  answered_at timestamptz not null
);
