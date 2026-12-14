begin;
set local lock_timeout = '5s';

create or replace function public.admin_workspace_metrics()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'UTC')::date;
  utc_start timestamptz := today::timestamp at time zone 'UTC';
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and account_status = 'active'
  ) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'active_agents', (select count(*) from public.profiles where is_active and account_status = 'active'),
    'emails_sent_today', (select count(*) from public.job_applications
      where sent_at >= utc_start and sent_at < utc_start + interval '24 hours'),
    'days', (
      select jsonb_agg(jsonb_build_object('day', today - offset_days, 'runs', coalesce(runs.total, 0))
        order by offset_days desc)
      from generate_series(0, 6) as offsets(offset_days)
      left join (
        select (started_at at time zone 'UTC')::date as run_date, count(*) as total
        from public.agent_runs
        where started_at >= utc_start - interval '144 hours' and started_at < utc_start + interval '24 hours'
        group by 1
      ) as runs on runs.run_date = today - offset_days
    )
  );
end
$$;

revoke all on function public.admin_workspace_metrics() from public, anon, authenticated;
grant execute on function public.admin_workspace_metrics() to authenticated;
notify pgrst, 'reload schema';
commit;
