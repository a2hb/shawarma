-- The admin's Settings page (Admin, Settings; server/src/appSettings/): every feature switch and limit that used to be
-- an environment variable. One row per setting the admin has saved; a setting with no row falls back to its
-- environment variable, then to its default (appSettings/registry.ts). Secrets never come here: they stay in the
-- environment (Infisical). Every change is also written to admin_audit (who, key, old -> new).
--
-- New table only: safe with rows anywhere, and the release before this one never reads it.
create table if not exists app_settings (
  key text primary key check (key ~ '^[a-zA-Z][a-zA-Z0-9]{0,63}$'),
  value jsonb not null,
  updated_by citext not null,
  updated_at timestamptz not null default now()
);
