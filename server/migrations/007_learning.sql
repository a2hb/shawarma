-- On by default; Settings turns it off.
alter table users add column if not exists learn_from_decisions boolean not null default true;
