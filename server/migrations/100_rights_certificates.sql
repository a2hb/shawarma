-- A track's rights certificate (certificates/store.ts): what its maker may do with one version of it, by the plan they
-- took it on. The public page /certificate/<id> reads it. It stays when the track is deleted (a game may be out with it)
-- and goes with the account. Only adds a table: the version of the server before this one never reads it.
create table if not exists rights_certificates (
  id text primary key check (id ~ '^SH(-[A-Z2-9]{4}){3}$'),
  owner_id uuid not null references users on delete cascade,
  project_id uuid not null,
  version_seq integer not null,
  track text not null,
  tier text not null check (tier in ('free', 'pro', 'studio', 'track')),
  terms text not null,
  credits jsonb not null default '[]',
  show_name boolean not null default false,
  issued_at timestamptz not null default now(),
  -- asking again for the same thing is the same certificate
  unique (project_id, version_seq, tier, terms, track)
);
create index if not exists rights_certificates_owner on rights_certificates (owner_id, issued_at desc);
