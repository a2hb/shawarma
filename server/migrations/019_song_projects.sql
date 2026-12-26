-- Projects: a folder of songs (each song is a chat) with what Shawarma should remember about all of them and the
-- sounds to build with. The table is song_groups: "projects" already holds the songs.
create table song_groups (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users on delete cascade,
  name text not null,
  memory text not null default '',
  sounds text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index song_groups_owner on song_groups (owner_id);
alter table projects add column group_id uuid references song_groups on delete set null;
