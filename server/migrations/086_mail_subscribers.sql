-- "One track a week by email": people who asked for it on /daily or /library, with no account. Code: trackMail/.
-- Double opt-in: a row is `pending` until the button of the one confirmation mail is pressed, and a pending row goes
-- after 7 days.
--   address        gone (null) from the moment the mails stop; `address_hash` (SHA-256 of the lower-cased address) stays,
--                  so an address that bounced or complained is never mailed again
--   token_hash     SHA-256 of the confirmation link's token (the token itself is only in the mail)
--   asked_at       when the last confirmation was asked for: at most one a day per address
--   mail_subscriber_sends   one row per person and mail (`confirm:<time>`, `week:<the Monday's date>`), written before
--                  the send, so two servers never send one twice; `provider_id` finds the row of a bounce report
-- Only adds tables: the release before this one runs unchanged beside it.
create table if not exists mail_subscribers (
  id uuid primary key default gen_random_uuid(),
  address text,
  address_hash text not null unique,
  lang text not null default 'en' check (lang in ('en', 'ar')),
  page text not null check (page in ('daily', 'library')),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'stopped')),
  token_hash text,
  created_at timestamptz not null default now(),
  asked_at timestamptz not null default now(),
  confirmed_at timestamptz,
  stopped_at timestamptz,
  stop_reason text check (stop_reason in ('unsubscribed', 'bounced', 'complained', 'account_deleted')),
  check ((status = 'stopped') = (address is null))
);
create index if not exists mail_subscribers_status on mail_subscribers (status, asked_at);
create unique index if not exists mail_subscribers_token on mail_subscribers (token_hash) where token_hash is not null;

create table if not exists mail_subscriber_sends (
  subscriber_id uuid not null references mail_subscribers on delete cascade,
  kind text not null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  attempts integer not null default 1,
  provider_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  complained_at timestamptz,
  primary key (subscriber_id, kind)
);
create index if not exists mail_subscriber_sends_provider on mail_subscriber_sends (provider_id) where provider_id is not null;
create index if not exists mail_subscriber_sends_at on mail_subscriber_sends (created_at);
