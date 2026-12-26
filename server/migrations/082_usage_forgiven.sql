-- A reply cut by a deploy's restart: its rounds were really paid for, so they stay in usage_events for the company's
-- money views, but they are not the person's: the allowance (billing/allowance.ts) leaves them out.
alter table usage_events add column if not exists forgiven boolean not null default false;
