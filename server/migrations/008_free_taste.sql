-- The free taste of the assistant (plans.ts FREE_TASTE): each Free account gets a few replies, once ever.
-- free_taste_replies counts the replies used (a reply that cost money counts once, however many model
-- rounds it took); usage_events.free_taste marks the spend on them, which FREE_TASTE_DAILY_CAP_USD caps
-- for everyone together per UTC day. cap_hits learns the pool's kind.
alter table users add column if not exists free_taste_replies integer not null default 0;
alter table usage_events add column if not exists free_taste boolean not null default false;
alter table cap_hits drop constraint if exists cap_hits_kind_check;
alter table cap_hits add constraint cap_hits_kind_check check (kind in ('allowance', 'global_cap', 'trial_cap', 'taste_cap'));
