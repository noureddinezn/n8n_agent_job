begin;
set local lock_timeout = '5s';

create table if not exists public.outreach_campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  status text not null default 'running' check (status in ('running', 'paused')),
  interval_minutes integer not null check (interval_minutes between 10 and 120),
  created_at timestamptz not null default now(),
  unique (user_id, id)
);
alter table public.outreach_campaigns enable row level security;
revoke all on public.outreach_campaigns from anon, authenticated;
grant select on public.outreach_campaigns to authenticated;
grant all on public.outreach_campaigns to service_role;
drop policy if exists outreach_campaigns_own on public.outreach_campaigns;
create policy outreach_campaigns_own on public.outreach_campaigns for select
to authenticated using (user_id = auth.uid());

alter table public.job_applications add column if not exists outreach_campaign_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.job_applications'::regclass
    and conname = 'job_applications_outreach_campaign_fkey') then
    alter table public.job_applications add constraint job_applications_outreach_campaign_fkey
      foreign key (user_id, outreach_campaign_id) references public.outreach_campaigns(user_id, id)
      on delete cascade;
  end if;
end
$$;
create index if not exists job_apps_outreach_campaign_idx on public.job_applications
  (outreach_campaign_id, status, created_at, id) where outreach_campaign_id is not null;

create table if not exists public.outreach_platform_settings (
  id boolean primary key default true check (id),
  paused boolean not null default false,
  minimum_interval_minutes integer not null default 10 check (minimum_interval_minutes between 10 and 120),
  daily_cap integer not null default 50 check (daily_cap between 1 and 50)
);
insert into public.outreach_platform_settings (id) values (true) on conflict do nothing;
create table if not exists public.outreach_sender_pacing (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  next_send_at timestamptz not null
);
alter table public.outreach_platform_settings enable row level security;
alter table public.outreach_sender_pacing enable row level security;
revoke all on public.outreach_platform_settings, public.outreach_sender_pacing from public, anon, authenticated;
grant all on public.outreach_platform_settings, public.outreach_sender_pacing to service_role;

create or replace function public.start_outreach_campaign(
  p_name text, p_subject text, p_message text, p_interval integer, p_rows jsonb, p_confirmed boolean
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  sender_name text;
  campaign_id uuid;
  imported integer;
begin
  if owner_id is null then raise exception 'Sign in to start a campaign' using errcode = '42501'; end if;
  select coalesce(nullif(btrim(full_name), ''), 'Applicant') into sender_name
    from public.profiles where id = owner_id and account_status = 'active' and is_active;
  if sender_name is null or not exists (select 1 from public.user_email_accounts
    where user_id = owner_id and provider = 'gmail' and status = 'connected') then
    raise exception 'Approve the account, connect Gmail and start the agent first' using errcode = '42501';
  end if;
  if p_confirmed is not true or nullif(btrim(p_name), '') is null or length(p_name) > 100
    or nullif(btrim(p_subject), '') is null or length(p_subject) > 170 or p_subject ~ '[[:cntrl:]]'
    or nullif(btrim(p_message), '') is null or length(p_message) > 5000
    or p_interval is null or p_interval not between 10 and 120
    or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Check the campaign details and confirm sending' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 500 or pg_column_size(p_rows) > 1048576 then
    raise exception 'Include between 1 and 500 company rows' using errcode = '22023';
  end if;

  insert into public.outreach_campaigns (user_id, name, interval_minutes)
  values (owner_id, btrim(p_name), p_interval) returning id into campaign_id;

  with clean as (
    select left(btrim(row->>'name'), 200) as company, lower(btrim(row->>'email')) as email,
      left(btrim(row->>'website'), 1000) as website
    from jsonb_array_elements(p_rows) as row
    where jsonb_typeof(row) = 'object'
      and nullif(btrim(row->>'name'), '') is not null and (row->>'name') !~ '[[:cntrl:]]'
      and length(btrim(row->>'email')) <= 254
      and btrim(row->>'email') ~* '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$'
  ), distinct_contacts as (
    select distinct on (email) company, email,
      case when website ~* '^https?://[a-z0-9.-]+([/?#][^[:space:]]*)?$' then website end as website
    from clean order by email, company, website
  )
  insert into public.job_applications (
    user_id, outreach_campaign_id, external_job_id, company_name, job_title, job_url, company_website,
    recruiter_email, source, status, email_subject, email_body
  )
  select owner_id, campaign_id, 'excel:' || md5(email), company, 'Spontaneous application',
    website, website, email, 'csv_import', 'approved',
    left(replace(replace(btrim(p_subject), '{{company}}', company), '{{full_name}}',
      regexp_replace(sender_name, '[[:cntrl:]]', '', 'g')), 255),
    'Subject: ' || left(replace(replace(btrim(p_subject), '{{company}}', company), '{{full_name}}',
      regexp_replace(sender_name, '[[:cntrl:]]', '', 'g')), 255) || E'\n\n' ||
      replace(replace(btrim(p_message), '{{company}}', company), '{{full_name}}', sender_name)
  from distinct_contacts
  on conflict do nothing;
  get diagnostics imported = row_count;
  if imported = 0 then
    delete from public.outreach_campaigns where id = campaign_id;
    campaign_id := null;
  end if;
  return jsonb_build_object('id', campaign_id, 'imported', imported, 'skipped', jsonb_array_length(p_rows) - imported);
end
$$;

create or replace function public.set_outreach_campaign_paused(p_id uuid, p_paused boolean)
returns boolean language sql security definer set search_path = ''
as $$
  with updated as (
    update public.outreach_campaigns
    set status = case when p_paused then 'paused' else 'running' end
    where id = p_id and user_id = auth.uid() and p_paused is not null returning id
  )
  select exists(select 1 from updated)
$$;

create or replace function public.my_outreach_campaigns()
returns table (id uuid, name text, status text, interval_minutes integer, created_at timestamptz,
  queued bigint, sent bigint, failed bigint)
language sql stable security invoker set search_path = ''
as $$
  select c.id, c.name, c.status, c.interval_minutes, c.created_at,
    count(j.id) filter (where j.status = 'approved'),
    count(j.id) filter (where j.status in ('sent', 'replied')),
    count(j.id) filter (where j.status = 'failed')
  from public.outreach_campaigns c left join public.job_applications j
    on j.outreach_campaign_id = c.id and j.user_id = c.user_id
  where c.user_id = auth.uid()
  group by c.id order by c.created_at desc, c.id limit 30
$$;

create or replace function public.outreach_admin_dashboard(p_settings jsonb default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  settings public.outreach_platform_settings%rowtype;
begin
  if not exists (select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and account_status = 'active') then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
  if p_settings is not null then
    update public.outreach_platform_settings set
      paused = (p_settings->>'paused')::boolean,
      minimum_interval_minutes = (p_settings->>'minimum_interval_minutes')::integer,
      daily_cap = (p_settings->>'daily_cap')::integer
    where id;
  end if;
  select * into settings from public.outreach_platform_settings where id;
  return jsonb_build_object(
    'paused', settings.paused, 'minimum_interval_minutes', settings.minimum_interval_minutes, 'daily_cap', settings.daily_cap,
    'running', (select count(*) from public.outreach_campaigns c where c.status = 'running'
      and exists (select 1 from public.job_applications j where j.outreach_campaign_id = c.id and j.status = 'approved')),
    'paused_campaigns', (select count(*) from public.outreach_campaigns where status = 'paused'),
    'queued', (select count(*) from public.job_applications where outreach_campaign_id is not null and status = 'approved'),
    'sent_today', (select count(*) from public.job_applications where outreach_campaign_id is not null
      and status in ('sent','replied') and sent_at >= date_trunc('day', now(), 'UTC')),
    'failed', (select count(*) from public.job_applications where outreach_campaign_id is not null and status = 'failed')
  );
end
$$;

revoke all on function public.start_outreach_campaign(text,text,text,integer,jsonb,boolean),
  public.set_outreach_campaign_paused(uuid,boolean), public.my_outreach_campaigns(),
  public.outreach_admin_dashboard(jsonb) from public, anon, authenticated;
grant execute on function public.start_outreach_campaign(text,text,text,integer,jsonb,boolean),
  public.set_outreach_campaign_paused(uuid,boolean), public.my_outreach_campaigns(),
  public.outreach_admin_dashboard(jsonb) to authenticated;

create or replace function public.guard_outreach_reservation()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  campaign record;
  now_at timestamptz := clock_timestamp();
  quota integer;
begin
  if tg_op = 'INSERT' then
    if new.outreach_campaign_id is not null and current_user in ('anon','authenticated') then
      raise exception 'Start the campaign through the dashboard' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.outreach_campaign_id is distinct from old.outreach_campaign_id and current_user in ('anon','authenticated') then
    raise exception 'The campaign link cannot be edited' using errcode = '42501';
  end if;
  if old.outreach_campaign_id is not null and current_user in ('anon','authenticated')
    and (new.sent_at, new.gmail_message_id, new.gmail_thread_id)
      is distinct from (old.sent_at, old.gmail_message_id, old.gmail_thread_id) then
    raise exception 'Campaign delivery records are managed by the sender' using errcode = '42501';
  end if;
  if old.outreach_campaign_id is not null and old.status = 'approved' and new.status = 'sent'
    and new.gmail_message_id is not null and current_user not in ('anon','authenticated') then
    update public.outreach_sender_pacing as pacing
    set next_send_at = greatest(pacing.next_send_at,
      now_at + make_interval(mins => greatest(c.interval_minutes, s.minimum_interval_minutes)))
    from public.outreach_campaigns c cross join public.outreach_platform_settings s
    where c.id = old.outreach_campaign_id and pacing.user_id = old.user_id;
  end if;
  if old.outreach_campaign_id is null or old.status <> 'approved' or new.status <> 'approved'
    or old.sent_at is not null or new.sent_at is null then
    return new;
  end if;
  if current_user in ('anon','authenticated') then
    raise exception 'Only the sender can reserve outreach' using errcode = '42501';
  end if;
  select c.status, greatest(c.interval_minutes, s.minimum_interval_minutes) as gap, s.daily_cap, s.paused
  into campaign from public.outreach_campaigns c cross join public.outreach_platform_settings s
  where c.id = old.outreach_campaign_id and c.user_id = old.user_id for share of c, s;
  if not found or campaign.status <> 'running' or campaign.paused then return null; end if;

  select least(coalesce(daily_email_limit, 0), campaign.daily_cap) into quota from public.profiles
  where id = old.user_id and account_status = 'active' and is_active;
  if coalesce(quota, 0) <= 0 or not exists (select 1 from public.user_email_accounts
    where user_id = old.user_id and provider = 'gmail' and status = 'connected') then return null; end if;
  if (select count(*) from public.job_applications where user_id = old.user_id
      and sent_at >= date_trunc('day', now_at, 'UTC') and sent_at < date_trunc('day', now_at, 'UTC') + interval '1 day') >= quota then
    return null;
  end if;

  insert into public.outreach_sender_pacing (user_id, next_send_at)
  values (old.user_id, now_at + make_interval(mins => campaign.gap))
  on conflict (user_id) do update set next_send_at = excluded.next_send_at
  where outreach_sender_pacing.next_send_at <= now_at;
  if not found then return null; end if;
  return new;
end
$$;
drop trigger if exists trg_guard_outreach_reservation on public.job_applications;
create trigger trg_guard_outreach_reservation before insert or update on public.job_applications
for each row execute function public.guard_outreach_reservation();

create or replace view public.outreach_dispatch_jobs with (security_invoker = true) as
select distinct on (j.user_id) j.*
from public.job_applications j
join public.outreach_campaigns c on c.id = j.outreach_campaign_id and c.user_id = j.user_id
join public.profiles p on p.id = j.user_id and p.is_active and p.account_status = 'active'
cross join public.outreach_platform_settings s
left join public.outreach_sender_pacing t on t.user_id = j.user_id
where not s.paused and c.status = 'running' and j.status = 'approved' and j.sent_at is null
  and coalesce(t.next_send_at, '-infinity') <= now()
  and exists (select 1 from public.user_email_accounts a
    where a.user_id = j.user_id and a.provider = 'gmail' and a.status = 'connected')
order by j.user_id, j.created_at, j.id;

revoke all on public.outreach_dispatch_jobs from public, anon, authenticated;
grant select on public.outreach_dispatch_jobs to service_role;

create or replace view public.outreach_dispatch_profiles with (security_invoker = true) as
select p.*, true as campaign_dispatch from public.profiles p
where exists (select 1 from public.outreach_dispatch_jobs j where j.user_id = p.id);

revoke all on public.outreach_dispatch_profiles from public, anon, authenticated;
grant select on public.outreach_dispatch_profiles to service_role;

notify pgrst, 'reload schema';
commit;
