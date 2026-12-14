begin;
set local lock_timeout = '5s';

alter table public.outreach_campaigns
  drop constraint if exists outreach_campaigns_interval_minutes_check,
  add constraint outreach_campaigns_interval_minutes_check
    check (interval_minutes between 2 and 120);

alter table public.outreach_platform_settings
  drop constraint if exists outreach_platform_settings_minimum_interval_minutes_check,
  add constraint outreach_platform_settings_minimum_interval_minutes_check
    check (minimum_interval_minutes between 2 and 120),
  alter column minimum_interval_minutes set default 2;

update public.outreach_platform_settings
set minimum_interval_minutes = 2
where id and minimum_interval_minutes = 10;

do $$
declare
  definition text := pg_get_functiondef(
    'public.start_outreach_campaign(text,text,text,integer,jsonb,boolean)'::regprocedure
  );
begin
  if strpos(definition, 'p_interval not between 10 and 120') > 0 then
    execute replace(definition, 'p_interval not between 10 and 120',
      'p_interval not between 2 and 120');
  elsif strpos(definition, 'p_interval not between 2 and 120') = 0 then
    raise exception 'Unexpected start_outreach_campaign interval validation';
  end if;
end
$$;

notify pgrst, 'reload schema';
commit;
