-- A project in the trash no longer holds its slug: the same name can be created again (as before, when
-- a deleted project's folder moved to .trash). Slugs stay unique among each owner's live projects.
alter table projects drop constraint projects_owner_id_slug_key;
create unique index projects_owner_slug_live on projects (owner_id, slug) where trashed_at is null;
create index projects_owner_updated on projects (owner_id, updated_at desc) where trashed_at is null;
-- one row per (project, stem, kind) already; listing a project's exports reads by project
create index exports_project on exports (project_id, created_at desc);
