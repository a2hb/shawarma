-- An ask nobody answers expires; it never runs because nobody answered. Only adds tables.
create table if not exists operator_asks (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  -- approve: a yes or no; post: something the operator does by hand (marked posted); input: numbers only
  -- the operator can read (a video's views), sent back as the note; done: what an automation did alone (no
  -- answer needed); report: the weekly report
  kind text not null check (kind in ('approve', 'post', 'input', 'done', 'report')),
  title text not null,
  -- short markdown: why, the evidence, the cost, what happens on approval
  body text not null default '',
  -- [{label, url}]: the plan doc, the release, the file
  links jsonb not null default '[]',
  status text not null default 'open' check (status in ('open', 'approved', 'rejected', 'posted', 'answered', 'expired', 'closed')),
  expires_at timestamptz,
  decided_at timestamptz,
  decided_by text,
  -- the operator's words with a decision ("make it 2 weeks")
  note text,
  -- the sender's own key, so asking twice for the same thing makes one card
  dedupe_key text unique
);
create index if not exists operator_asks_status on operator_asks (status, created_at);

create table if not exists operator_ask_images (
  ask_id bigint not null references operator_asks on delete cascade,
  n integer not null,
  mime text not null check (mime in ('image/png', 'image/jpeg')),
  caption text not null default '',
  data bytea not null,
  primary key (ask_id, n)
);

-- one row: whether the operator paused the automation, and when it last checked in
create table if not exists operator_state (
  id boolean primary key default true check (id),
  paused boolean not null default false,
  changed_at timestamptz not null default now(),
  changed_by text,
  last_seen_at timestamptz
);
insert into operator_state (id) values (true) on conflict do nothing;
