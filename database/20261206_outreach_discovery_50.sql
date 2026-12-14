begin;
set local lock_timeout = '5s';

alter table public.outreach_discovery_usage
  drop constraint if exists outreach_discovery_usage_searches_check;
alter table public.outreach_discovery_usage
  add constraint outreach_discovery_usage_searches_check check (searches between 1 and 50);

create or replace function public.claim_outreach_discovery(p_user_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  used integer;
begin
  if not exists (select 1 from public.profiles where id = p_user_id and account_status = 'active') then
    return -2;
  end if;
  insert into public.outreach_discovery_usage as usage (user_id, usage_day, searches)
  values (p_user_id, (clock_timestamp() at time zone 'UTC')::date, 1)
  on conflict (user_id, usage_day) do update
    set searches = usage.searches + 1
    where usage.searches < 50
  returning searches into used;

  return coalesce(50 - used, -1);
end;
$$;

revoke all on function public.claim_outreach_discovery(uuid) from public, anon, authenticated;
grant execute on function public.claim_outreach_discovery(uuid) to service_role;

notify pgrst, 'reload schema';
commit;

