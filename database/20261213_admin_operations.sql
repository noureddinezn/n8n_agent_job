begin;
set local lock_timeout = '5s';

insert into public.outreach_platform_settings (id, paused)
values (true, true) on conflict (id) do nothing;

alter table public.profiles
  add column if not exists admin_email_cap integer not null default 50 check (admin_email_cap between 0 and 50),
  add column if not exists daily_search_limit integer not null default 50 check (daily_search_limit between 0 and 50);

create or replace function public.enforce_admin_quotas()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.admin_email_cap <> 50 or new.daily_search_limit <> 50 then
        raise exception 'Admin access required' using errcode = '42501';
      end if;
    elsif (new.admin_email_cap, new.daily_search_limit) is distinct from (old.admin_email_cap, old.daily_search_limit) then
      raise exception 'Admin access required' using errcode = '42501';
    end if;
  end if;
  new.daily_email_limit := least(new.daily_email_limit, new.admin_email_cap);
  return new;
end
$$;
drop trigger if exists trg_enforce_admin_quotas on public.profiles;
create trigger trg_enforce_admin_quotas before insert or update on public.profiles
for each row execute function public.enforce_admin_quotas();

create or replace function public.claim_outreach_discovery(p_user_id uuid)
returns integer language plpgsql set search_path = ''
as $$
declare
  used integer;
  quota integer;
begin
  select daily_search_limit into quota from public.profiles
  where id = p_user_id and account_status = 'active' for share;
  if not found then return -2; end if;
  if quota = 0 then return -1; end if;
  insert into public.outreach_discovery_usage as usage (user_id, usage_day, searches)
  values (p_user_id, (clock_timestamp() at time zone 'UTC')::date, 1)
  on conflict (user_id, usage_day) do update set searches = usage.searches + 1
    where usage.searches < quota returning searches into used;
  return coalesce(quota - used, -1);
end
$$;
revoke all on function public.claim_outreach_discovery(uuid) from public, anon, authenticated;
grant execute on function public.claim_outreach_discovery(uuid) to service_role;

create or replace function public.pause_suspended_campaigns()
returns trigger language plpgsql set search_path = ''
as $$
begin
  update public.outreach_campaigns set status = 'paused'
    where user_id = new.id and status = 'running';
  return null;
end
$$;
drop trigger if exists trg_pause_suspended_campaigns on public.profiles;
create trigger trg_pause_suspended_campaigns after update of account_status on public.profiles
for each row when (new.account_status = 'suspended' and old.account_status is distinct from new.account_status)
execute function public.pause_suspended_campaigns();

create table if not exists public.admin_llm_usage_daily (
  day date not null,
  provider text not null check (provider in ('gemini', 'openrouter', 'nvidia', 'openai')),
  attempts bigint not null,
  failures bigint not null,
  rate_limits bigint not null,
  metered_attempts bigint not null,
  tokens bigint not null,
  primary key (day, provider)
);
alter table public.admin_llm_usage_daily enable row level security;
revoke all on public.admin_llm_usage_daily from public, anon, authenticated;

create or replace function public.record_admin_llm_usage(p_attempts jsonb)
returns void language sql security definer set search_path = ''
as $$
  insert into public.admin_llm_usage_daily as usage
    (day, provider, attempts, failures, rate_limits, metered_attempts, tokens)
  select (now() at time zone 'UTC')::date, provider, count(*),
    count(*) filter (where not ok), count(*) filter (where rate_limited), count(tokens),
    coalesce(sum(tokens), 0)
  from jsonb_to_recordset(p_attempts) as a(provider text, ok boolean, rate_limited boolean, tokens bigint)
  group by provider
  on conflict (day, provider) do update set
    attempts = usage.attempts + excluded.attempts,
    failures = usage.failures + excluded.failures,
    rate_limits = usage.rate_limits + excluded.rate_limits,
    metered_attempts = usage.metered_attempts + excluded.metered_attempts,
    tokens = usage.tokens + excluded.tokens
$$;
revoke all on function public.record_admin_llm_usage(jsonb) from public, anon, authenticated;
grant execute on function public.record_admin_llm_usage(jsonb) to service_role;

create or replace function public.admin_user_stats(p_ids uuid[])
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(p.id, jsonb_build_object(
    'emails_sent', (select count(*) from public.job_applications where user_id = p.id and status in ('sent', 'replied')),
    'campaigns', (select count(*) from public.outreach_campaigns where user_id = p.id),
    'daily_email_limit', p.daily_email_limit,
    'admin_email_cap', p.admin_email_cap,
    'daily_search_limit', p.daily_search_limit
  )), '{}'::jsonb) from public.profiles p where p.id = any(p_ids)
$$;
revoke all on function public.admin_user_stats(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_user_stats(uuid[]) to service_role;

create or replace function public.admin_user_details(p_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'profile', jsonb_build_object('job_title', p.job_title, 'target_locations', p.target_locations,
      'top_skills', p.top_skills, 'ai_search_queries', p.ai_search_queries, 'full_name', p.full_name,
      'github_url', p.github_url, 'linkedin_url', p.linkedin_url, 'portfolio_url', p.portfolio_url),
    'gmail', (select jsonb_agg(to_jsonb(g)) from (
      select status, token_expires_at from public.user_email_accounts where user_id = p.id
      order by updated_at desc limit 5
    ) g),
    'applications', (select jsonb_agg(to_jsonb(j)) from (
      select id, company_name, job_title, recruiter_email, region, status,
        case when status in ('sent', 'replied') then sent_at end as sent_at
      from public.job_applications where user_id = p.id order by created_at desc, id limit 25
    ) j),
    'campaigns', (select jsonb_agg(to_jsonb(c)) from (
      select c.id, c.name, c.status,
        count(j.id) filter (where j.status = 'approved') as queued,
        count(j.id) filter (where j.status in ('sent', 'replied')) as sent,
        count(j.id) filter (where j.status = 'failed') as failed
      from public.outreach_campaigns c left join public.job_applications j on j.outreach_campaign_id = c.id
      where c.user_id = p.id group by c.id order by c.created_at desc, c.id limit 20
    ) c),
    'runs', (select jsonb_agg(to_jsonb(r)) from (
      select status, jobs_scraped, emails_sent, started_at
      from public.agent_runs where user_id = p.id order by started_at desc limit 15
    ) r)
  ) from public.profiles p where p.id = p_id
$$;
revoke all on function public.admin_user_details(uuid) from public, anon, authenticated;
grant execute on function public.admin_user_details(uuid) to service_role;

create or replace function public.admin_workspace_metrics()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  today date := (now() at time zone 'UTC')::date;
  utc_start timestamptz := today::timestamp at time zone 'UTC';
  totals jsonb;
begin
  if not exists (select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and account_status = 'active') then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'offers', count(*), 'emails_sent', count(*) filter (where status in ('sent', 'replied')),
    'emails_failed', count(*) filter (where status = 'failed'),
    'emails_sent_today', count(*) filter (where status in ('sent', 'replied')
      and sent_at >= utc_start and sent_at < utc_start + interval '24 hours')
  ) into totals from public.job_applications;

  return totals || jsonb_build_object(
    'active_agents', (select count(*) from public.profiles where is_active and account_status = 'active'),
    'outreach_paused', (select paused from public.outreach_platform_settings where id),
    'active_campaigns', (select count(*) from public.outreach_campaigns c join public.profiles p on p.id = c.user_id
      where c.status = 'running' and p.account_status = 'active' and p.is_active
      and exists (select 1 from public.job_applications j where j.outreach_campaign_id = c.id and j.status = 'approved')),
    'providers', (select jsonb_agg(to_jsonb(p) order by provider) from (
      select provider, sum(attempts) as attempts, sum(failures) as failures, sum(rate_limits) as rate_limits,
        sum(tokens) filter (where metered_attempts > 0) as tokens, sum(metered_attempts) as metered_attempts
      from public.admin_llm_usage_daily group by provider
    ) p),
    'failed_runs', (select jsonb_agg(to_jsonb(r)) from (
      select status, started_at, finished_at, jobs_scraped, emails_sent,
        case
          when error_message ilike '%gmail%' then 'Gmail authorization or sending'
          when error_message ~* 'rate.limit|(^|[^0-9])429([^0-9]|$)' then 'Rate limit'
          when error_message ~* 'LLM|gemini|openai|scor' then 'AI matching'
          when error_message ~* 'source|search|scrap' then 'Job discovery'
          else 'Agent run'
        end as category
      from public.agent_runs
      where status <> 'completed' and finished_at is not null order by started_at desc limit 15
    ) r),
    'days', (select jsonb_agg(jsonb_build_object('day', today - offsets.n, 'runs', coalesce(runs.total, 0)) order by offsets.n desc)
      from generate_series(0, 6) as offsets(n)
      left join (select (started_at at time zone 'UTC')::date run_date, count(*) total from public.agent_runs
        where started_at >= utc_start - interval '144 hours' and started_at < utc_start + interval '24 hours'
        group by 1) runs on runs.run_date = today - offsets.n)
  );
end
$$;

revoke all on function public.admin_workspace_metrics() from public, anon, authenticated;
grant execute on function public.admin_workspace_metrics() to authenticated;
notify pgrst, 'reload schema';
commit;
