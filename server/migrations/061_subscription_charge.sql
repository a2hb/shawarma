-- Until now the app named the plan's dollar price for every subscriber; a subscription bought at the riyal price
-- (SAR 49, VAT inside) renews in riyals, so "Renews ... for $12" would be wrong.
--
--   charge_currency  ISO 4217, lower case as Polar sends it ('usd', 'sar')
--   charge_amount    what each period costs, in that currency's cents (4900 = SAR 49.00; 1200 = $12.00)
--
-- Both are null for a row with no paid subscription, and for one that the release before this one writes while the
-- two run side by side (it does not know the columns). A null reads as before: the plan's dollar price, or no amount
-- named when the item also has a riyal price (billing/routes.ts).
--
-- Every paid subscription that exists was bought in US dollars at the plan's price (no other price has ever been
-- sold: the riyal price ships switched off in this release), so those rows get exactly that. The next sync of each
-- writes Polar's own word over it.
--
-- Only adds two nullable columns and fills them once. The release before this one runs unchanged beside it.
alter table subscriptions add column if not exists charge_currency text check (charge_currency ~ '^[a-z]{3}$');
alter table subscriptions add column if not exists charge_amount integer check (charge_amount > 0);
update subscriptions set charge_currency = 'usd',
  charge_amount = case plan when 'pro' then case billing_interval when 'year' then 12000 else 1200 end
                            else case billing_interval when 'year' then 29000 else 2900 end end
where plan in ('pro', 'studio') and status in ('active', 'trialing', 'past_due') and billing_interval is not null
  and polar_subscription_id is not null and charge_currency is null;
