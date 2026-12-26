-- Songs made before signing up (demo/tryRoutes.ts): one per phone (a signed cookie), made by the AI under the
-- visitors' daily budget (billing/budgets.ts). Kept so the phone gets its song back, and copied into the
-- account when the person signs up to keep it (/open?try=<id>). The id is random and unguessable; the request
-- is what they typed. Only adds a table, so the release before this one runs unchanged beside it.
create table if not exists visitor_songs (
  id text primary key,
  visitor_id text not null,
  request text not null,
  code text not null,
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now(),
  kept_by uuid references users on delete set null,
  kept_at timestamptz
);
create index if not exists visitor_songs_visitor on visitor_songs (visitor_id, created_at desc);
