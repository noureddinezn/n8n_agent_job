begin;
set local lock_timeout = '5s';

alter table public.profiles
  add column if not exists role text not null default 'user',
  add column if not exists account_status text not null default 'active',
  add column if not exists plan text not null default 'free';

alter table public.profiles
  drop constraint if exists profiles_admin_role_check,
  drop constraint if exists profiles_account_status_check,
  drop constraint if exists profiles_billing_plan_check;
alter table public.profiles
  add constraint profiles_admin_role_check check (role is not null and role in ('user', 'admin')),
  add constraint profiles_account_status_check check (account_status is not null and account_status in ('active', 'unpaid', 'suspended')),
  add constraint profiles_billing_plan_check check (plan is not null and plan in ('free', 'pro', 'enterprise'));

create or replace function public.guard_profile_admin_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if TG_OP = 'DELETE' then
      raise exception 'Profiles must be deleted through account management' using errcode = '42501';
    elsif TG_OP = 'INSERT' then
      if (new.role, new.account_status, new.plan) is distinct from ('user'::text, 'active'::text, 'free'::text) then
        raise exception 'Profile administration requires server access' using errcode = '42501';
      end if;
    elsif (new.role, new.account_status, new.plan) is distinct from (old.role, old.account_status, old.plan) then
      raise exception 'Profile administration requires server access' using errcode = '42501';
    end if;
  end if;

  if TG_OP = 'DELETE' then
    return old;
  end if;
  if new.account_status <> 'active' then
    new.is_active := false;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_admin_fields on public.profiles;
create trigger trg_guard_profile_admin_fields
before insert or update or delete on public.profiles
for each row execute function public.guard_profile_admin_fields();

alter table public.profiles enable row level security;
revoke truncate on table public.profiles from public, anon, authenticated;

create or replace function public.admin_list_users(
  p_search text default '',
  p_status text default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid, email text, full_name text, role text, account_status text, plan text,
  created_at timestamptz, gmail_connected boolean, applications_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.id, p.email, p.full_name, p.role, p.account_status, p.plan, p.created_at,
    exists (
      select 1 from public.user_email_accounts a
      where a.user_id = p.id and a.provider = 'gmail' and a.status = 'connected'
    ),
    (select count(*) from public.job_applications j where j.user_id = p.id)
  from (
    select profiles.id, profiles.email, profiles.full_name, profiles.role, profiles.account_status,
      profiles.plan, profiles.created_at
    from public.profiles
    where (p_status is null or profiles.account_status = p_status)
      and (coalesce(p_search, '') = '' or strpos(lower(coalesce(profiles.email, '')), lower(p_search)) > 0
        or strpos(lower(coalesce(profiles.full_name, '')), lower(p_search)) > 0)
    order by profiles.created_at desc nulls last, profiles.id
    limit least(greatest(coalesce(p_limit, 50), 1), 101) offset greatest(coalesce(p_offset, 0), 0)
  ) p
  order by p.created_at desc nulls last, p.id
$$;

revoke all on function public.admin_list_users(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_users(text, text, integer, integer) to service_role;

notify pgrst, 'reload schema';
commit;
