-- A person can log at most 5 missing sounds. A row past the cap is dropped quietly (the assistant goes on either
-- way). The name itself is checked by the assistant's tool (ai/agent.ts GAP_NAME).
create or replace function sound_gaps_cap() returns trigger language plpgsql as $$
begin
  if new.user_id is not null and (
    select count(*) from sound_gaps
     where user_id = new.user_id and created_at > new.created_at - interval '24 hours' and created_at <= new.created_at
  ) >= 5 then
    return null;
  end if;
  return new;
end $$;

drop trigger if exists sound_gaps_cap on sound_gaps;
create trigger sound_gaps_cap before insert on sound_gaps for each row execute function sound_gaps_cap();
create index if not exists sound_gaps_user_time on sound_gaps (user_id, created_at);
