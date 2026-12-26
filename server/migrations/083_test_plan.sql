-- A named test can give Studio, not only Pro.
--   tests.plan            the plan every member gets until the test's end: 'pro' (as every test before) or 'studio'.
--   plan_overrides.plan   (migration 005, until now always 'pro') the plan a grant gives (billing/allowance.ts
--                         effectivePlan). Its check learns 'studio'. A plain grant by hand stays Pro.
-- Additive: one column with a default every row already means, and a check replaced by a wider one that every row
-- passes. The release before this one writes no plan (the default 'pro') and reads none, so it runs unchanged beside it.
alter table tests add column if not exists plan text not null default 'pro' check (plan in ('pro', 'studio'));
alter table plan_overrides drop constraint if exists plan_overrides_plan_check;
alter table plan_overrides add constraint plan_overrides_plan_check check (plan in ('pro', 'studio'));
