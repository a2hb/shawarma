-- When a Pro trial ends (Polar's trial_end), while the subscription is `trialing`. Shown to the person
-- ("Pro's full allowance starts on ...") and kept as Polar last reported it; null when there is no trial.
alter table subscriptions add column trial_end timestamptz;
