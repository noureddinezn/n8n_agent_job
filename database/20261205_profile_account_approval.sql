begin;
set local lock_timeout = '5s';

alter table public.profiles
  alter column account_status set default 'pending_approval',
  add column if not exists agent_activation_pending boolean not null default false;

alter table public.profiles
  drop constraint if exists profiles_account_status_check,
  add constraint profiles_account_status_check check (
    account_status in ('pending_approval', 'active', 'unpaid', 'suspended')
  );

create or replace function public.guard_profile_admin_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  gmail_connected boolean;
  starting boolean := false;
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'DELETE' then
      raise exception 'Profiles must be deleted through account management' using errcode = '42501';
    elsif tg_op = 'INSERT' then
      if (new.role, new.account_status, new.plan, new.agent_activation_pending)
        is distinct from ('user'::text, 'pending_approval'::text, 'free'::text, false) then
        raise exception 'Profile administration requires server access' using errcode = '42501';
      end if;
    elsif (new.role, new.account_status, new.plan, new.agent_activation_pending)
      is distinct from (old.role, old.account_status, old.plan, old.agent_activation_pending) then
      raise exception 'Profile administration requires server access' using errcode = '42501';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  if new.account_status <> 'active' then
    new.is_active := false;
    new.agent_activation_pending := false;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.account_status <> 'active' then
      new.agent_activation_pending := true;
    end if;
    starting := new.is_active is true and old.is_active is not true;
  else
    starting := new.is_active is true;
  end if;

  if starting or new.agent_activation_pending then
    select exists (
      select 1 from public.user_email_accounts
      where user_id = new.id and provider = 'gmail' and status = 'connected'
    ) into gmail_connected;
    if not gmail_connected then
      if starting and not new.agent_activation_pending then
        raise exception 'Connect Gmail before starting the agent' using errcode = '23514';
      end if;
      new.is_active := false;
    else
      new.is_active := true;
      new.agent_activation_pending := false;
      new.activated_at := coalesce(new.activated_at, now());
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.sync_agent_gmail_activation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_id uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  profile_row public.profiles%rowtype;
  gmail_connected boolean;
begin
  select * into profile_row from public.profiles where id = profile_id for update;
  if not found or profile_row.account_status <> 'active' then
    return null;
  end if;

  select exists (
    select 1 from public.user_email_accounts
    where user_id = profile_id and provider = 'gmail' and status = 'connected'
  ) into gmail_connected;

  if gmail_connected and profile_row.agent_activation_pending then
    update public.profiles set is_active = true where id = profile_id;
  elsif not gmail_connected and profile_row.is_active then
    update public.profiles
      set is_active = false, agent_activation_pending = true
      where id = profile_id;
  end if;
  return null;
end;
$$;

revoke all on function public.sync_agent_gmail_activation() from public, anon, authenticated;

drop trigger if exists trg_sync_agent_gmail_activation on public.user_email_accounts;
create trigger trg_sync_agent_gmail_activation
after insert or update of status or delete on public.user_email_accounts
for each row execute function public.sync_agent_gmail_activation();

notify pgrst, 'reload schema';
commit;
