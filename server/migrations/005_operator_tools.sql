-- Operator tools: the admin view's suspensions, comped Pro and
-- allowance resets with their audit log; the sign-up funnel and cap hits; and the email log that keeps
-- every transactional email to once per person, kind and period.

-- suspended: sessions revoked and sign-in refused; allowance_reset_at: AI spend before it no longer
-- counts against the current period's allowance
alter table users add column suspended_at timestamptz;
alter table users add column suspended_reason text;
alter table users add column allowance_reset_at timestamptz;

-- Pro given by the operator until a date, on top of whatever Polar says (effectivePlan honours it)
create table plan_overrides (
  user_id uuid primary key references users on delete cascade,
  plan text not null default 'pro' check (plan = 'pro'),
  until timestamptz not null,
  created_by citext not null,
  created_at timestamptz not null default now()
);

-- every admin action; kept when the account is deleted (target set null), never holds the target's email
create table admin_audit (
  id bigserial primary key,
  admin_email citext not null,
  action text not null,
  target_user_id uuid references users on delete set null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index admin_audit_target on admin_audit (target_user_id, id desc);

-- the sign-up funnel: one row per person, step and `ref` (the subscription for billing steps)
create table funnel_events (
  id bigserial primary key,
  user_id uuid not null references users on delete cascade,
  kind text not null check (kind in ('signup', 'first_project', 'first_chat_refused_free', 'trial_started', 'trial_converted', 'canceled', 'churned')),
  ref text not null default '',
  meta jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (user_id, kind, ref)
);
create index funnel_events_time on funnel_events (created_at);

-- chat refused because a limit was reached (the person's allowance, the global or the trial pool cap)
create table cap_hits (
  id bigserial primary key,
  user_id uuid references users on delete cascade,
  kind text not null check (kind in ('allowance', 'global_cap', 'trial_cap')),
  created_at timestamptz not null default now()
);
create index cap_hits_time on cap_hits (created_at);

-- transactional email, at most once per (person, kind, period_key)
create table email_log (
  id bigserial primary key,
  user_id uuid not null references users on delete cascade,
  kind text not null,
  period_key text not null default '',
  status text not null check (status in ('sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0,
  error text,
  provider_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, kind, period_key)
);
