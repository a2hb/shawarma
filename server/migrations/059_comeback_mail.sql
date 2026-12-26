-- One row per account and mail kind, written BEFORE the mail is made or sent: the unique key is what keeps two
-- servers (a deploy) or a retried job from ever sending one mail twice. A row is never taken again: a mail that
-- failed, or whose server died after the row was written, is not sent later.
--
--   status   claimed (the row is taken, the mail is being made) -> sent | failed | skipped
--   variant  plain, or version: the day-3 mail that carries a new version of the track (proposal_id: the change
--            waiting in the track's chat; version_cost_usd: what making it cost, counted in the machine's daily cap)
--   link_id  the one-time sign-in link the mail's button carries (laptop_links.id; no key: links are purged)
--   opened_at        the link was used (the only "opened" there is: the mails carry no tracking picture)
--   unsubscribed_at  the person stopped the mails from this mail's link (unsubscribed_via: link or one_click)
--   bounced_at / complained_at  the mail provider's report for this mail (provider_id)
--
-- Only adds a table: the release before this one runs unchanged beside it.
create table if not exists comeback_mail (
  id bigserial primary key,
  user_id uuid not null references users on delete cascade,
  kind text not null check (kind in ('day1', 'day3', 'day7')),
  variant text not null default 'plain' check (variant in ('plain', 'version')),
  status text not null default 'claimed' check (status in ('claimed', 'sent', 'failed', 'skipped')),
  reason text,
  lang text,
  project_id uuid references projects on delete set null,
  proposal_id text,
  link_id bigint,
  provider_id text,
  version_cost_usd numeric(10, 6) not null default 0,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  opened_at timestamptz,
  unsubscribed_at timestamptz,
  unsubscribed_via text check (unsubscribed_via in ('link', 'one_click')),
  bounced_at timestamptz,
  complained_at timestamptz,
  unique (user_id, kind)
);
create index if not exists comeback_mail_link on comeback_mail (link_id) where link_id is not null;
create index if not exists comeback_mail_provider on comeback_mail (provider_id) where provider_id is not null;
create index if not exists comeback_mail_created on comeback_mail (created_at);
