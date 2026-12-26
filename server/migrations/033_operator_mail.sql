-- The server keeps the rules: every email the operator's automation sends or drafts is a row here, checked against the do-not-contact
-- list, the daily cap on first emails and the wording rules . A first contact or any reply outside
-- the three standing rules is a `mail` card in the Inbox; only the operator's Send there lets it go out. Only adds
-- tables and widens one check, so the release before this one runs unchanged beside it.

alter table operator_asks drop constraint if exists operator_asks_kind_check;
alter table operator_asks add constraint operator_asks_kind_check check (kind in ('approve', 'post', 'input', 'done', 'report', 'mail'));

create table if not exists operator_mail (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  -- outreach: a first email to someone new (a card); reply: an answer in a thread outside the standing rules
  -- (a card); howto, directory, followup: the three standing rules, sent without a card
  kind text not null check (kind in ('outreach', 'reply', 'howto', 'directory', 'followup')),
  -- the card that asks for the operator's Send (outreach and reply only)
  ask_id bigint unique references operator_asks on delete set null,
  -- one recipient, lower-cased; never a list
  to_address text not null,
  subject text not null,
  body text not null,
  -- the Resend thread and the email this one answers (null for a first email)
  thread_id text,
  reply_to_email_id text,
  -- outreach: why this person in particular would care, and the public pages that show it
  reason text not null default '',
  sources jsonb not null default '[]',
  -- draft: waits on the card; queued: Send tapped, it goes out on the next check; sending: a sender took
  -- it; sent; dropped: Drop tapped (or the card expired); blocked: the address went on the list before it went
  -- out; failed: Resend refused it
  status text not null check (status in ('draft', 'queued', 'sending', 'sent', 'dropped', 'blocked', 'failed')),
  approved_at timestamptz,
  approved_by text,
  claimed_at timestamptz,
  sent_at timestamptz,
  resend_id text,
  error text,
  -- the body without greeting and sign-off, so the same email is never sent to two people
  body_hash text not null default ''
);
create index if not exists operator_mail_status on operator_mail (status, kind);
create index if not exists operator_mail_thread on operator_mail (thread_id);
-- one follow-up a thread, ever; one standing-rule answer an email (never a ping-pong with an auto-responder)
create unique index if not exists operator_mail_one_followup on operator_mail (thread_id) where kind = 'followup' and status in ('sending', 'sent');
create unique index if not exists operator_mail_one_rule_answer on operator_mail (reply_to_email_id) where kind in ('howto', 'directory') and status in ('sending', 'sent');

-- what came in (each email is reported once): who, which thread, when, and what the server read in it. The
-- text itself stays in Resend; only these facts are kept, for the rules and the weekly numbers.
create table if not exists operator_mail_inbound (
  email_id text primary key,
  thread_id text not null,
  from_address text not null,
  subject text not null default '',
  received_at timestamptz not null,
  -- the person asked us to stop writing (they went on the list)
  opt_out boolean not null default false,
  -- an account's sign-up or sign-in code: never read
  signup_code boolean not null default false,
  -- the copy to the operator's own address went out
  copied_at timestamptz,
  -- it was answered, drafted an answer, or put it aside
  handled_at timestamptz,
  handled_as text,
  created_at timestamptz not null default now()
);
create index if not exists operator_mail_inbound_thread on operator_mail_inbound (thread_id, received_at);
create index if not exists operator_mail_inbound_new on operator_mail_inbound (handled_at) where handled_at is null;

-- never write to these addresses again: checked before every draft and every send
create table if not exists operator_mail_dnc (
  address text primary key,
  added_at timestamptz not null default now(),
  reason text not null default '',
  -- opt-out (they said no), loop, operator
  source text not null default 'loop'
);
