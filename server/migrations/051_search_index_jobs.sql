-- Example-search index jobs. The jobs now carry only ids and read the project, its chat and the person's learning
-- setting when they run (search/wire.ts), so a job that runs late cannot bring back a deleted track, a forgotten
-- decision, or an older version of the code.
--
-- 1. What a person told Shawarma to forget, and when: '*' is "Forget what it learned" (every decision),
--    'proposal:<id>' is one decision. A queued index job skips a decision made before this time.
create table if not exists search_forgotten (
  owner_id uuid not null references users on delete cascade,
  source_ref text not null,
  forgotten_at timestamptz not null default now(),
  primary key (owner_id, source_ref)
);

-- 2. Old index job payloads held the song code, project name, chat request and reason, and the jobs table is
--    never cleaned. Keep only the ids (the new handlers need nothing else).
update jobs
   set payload = jsonb_strip_nulls(jsonb_build_object(
         'ownerId', payload -> 'ownerId', 'projectId', payload -> 'projectId',
         'proposalId', payload -> 'proposalId', 'outcome', payload -> 'outcome'))
 where kind in ('index_version', 'index_proposal');

-- 3. Chunks that late jobs wrote back for tracks that are deleted or in the trash (trashing forgets them too).
delete from search_chunks c
 where c.scope = 'private' and c.features ? 'projectId'
   and not exists (select 1 from projects p
                    where p.id::text = c.features ->> 'projectId' and p.owner_id = c.owner_id and p.trashed_at is null);
