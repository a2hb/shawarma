-- AI routing (ai/router.ts): each chat request goes to the model it needs. One row per routed request: what
-- the router said, the signals, and the model that answered. It keeps a chat on Opus after a move up, feeds
-- the admin page, and is the labelled data a local router can later be trained on.
-- users.always_best_model: paid Pro's "Always use the best model" setting.
-- Only adds a column and a table: the release before this one runs unchanged beside it.
alter table users add column always_best_model boolean not null default false;

create table route_events (
  id bigserial primary key,
  user_id uuid not null references users on delete cascade,
  project_id uuid references projects on delete set null,
  tier text check (tier in ('small', 'normal', 'big')),
  unhappy boolean not null default false,
  undone boolean not null default false,
  repeat boolean not null default false,
  model text not null,
  effort text not null,
  reason text not null,
  router_ms integer,
  created_at timestamptz not null default now()
);
create index route_events_project_time on route_events (project_id, created_at desc);
create index route_events_time on route_events (created_at);
