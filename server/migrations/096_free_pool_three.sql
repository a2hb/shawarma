-- The free changes' daily pool is $3 (it was $1, seeded by migration 024). Only a budget nobody set by hand moves:
-- one the operator changed in Admin, Money stays as it is. The backstop over everyone not paying stays $5.
update daily_budgets set daily_usd = 3, updated_at = now() where pool = 'free' and updated_by = 'seed' and daily_usd = 1;
