begin;

insert into auth.users (id, email)
values
  ('e1000000-0000-4000-8000-000000000001', 'approval-first@example.invalid'),
  ('e1000000-0000-4000-8000-000000000002', 'gmail-first@example.invalid');

do $$
begin
  if (select count(*) from public.profiles
      where id::text like 'e1000000-0000-4000-8000-00000000000%'
      and account_status = 'pending_approval' and is_active is false) <> 2 then
    raise exception 'Newly created users must wait for approval';
  end if;
end
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e1000000-0000-4000-8000-000000000001', true);

do $$
begin
  begin
    update public.profiles set account_status = 'active'
    where id = 'e1000000-0000-4000-8000-000000000001';
    raise exception 'User self-approval should be forbidden';
  exception when insufficient_privilege then null;
  end;
  update public.profiles set is_active = true
  where id = 'e1000000-0000-4000-8000-000000000001';
  if exists (select 1 from public.profiles where id = 'e1000000-0000-4000-8000-000000000001' and is_active) then
    raise exception 'A pending user must not be able to start their agent';
  end if;
  if exists (select 1 from public.profiles where id = 'e1000000-0000-4000-8000-000000000002') then
    raise exception 'Profile RLS must isolate the other user';
  end if;
end
$$;
reset role;

set local role service_role;
update public.profiles set account_status = 'active'
where id = 'e1000000-0000-4000-8000-000000000001';
insert into public.user_email_accounts (user_id, email_address, access_token_enc, refresh_token_enc)
values ('e1000000-0000-4000-8000-000000000002', 'gmail-first@example.invalid', 'fixture', 'fixture');

do $$
begin
  if not exists (select 1 from public.profiles
    where id = 'e1000000-0000-4000-8000-000000000001'
    and account_status = 'active' and agent_activation_pending and is_active is false) then
    raise exception 'Approval alone should wait for Gmail';
  end if;
  if not exists (select 1 from public.profiles
    where id = 'e1000000-0000-4000-8000-000000000002'
    and account_status = 'pending_approval' and is_active is false) then
    raise exception 'Gmail alone should wait for approval';
  end if;
end
$$;

insert into public.user_email_accounts (user_id, email_address, access_token_enc, refresh_token_enc)
values ('e1000000-0000-4000-8000-000000000001', 'approval-first@example.invalid', 'fixture', 'fixture');
update public.profiles set account_status = 'active'
where id = 'e1000000-0000-4000-8000-000000000002';

do $$
begin
  if (select count(*) from public.profiles
      where id::text like 'e1000000-0000-4000-8000-00000000000%'
      and account_status = 'active' and is_active and not agent_activation_pending) <> 2 then
    raise exception 'Both approval orders should start their own agent';
  end if;
end
$$;

update public.profiles set is_active = false
where id = 'e1000000-0000-4000-8000-000000000001';
update public.user_email_accounts set status = 'expired'
where user_id in ('e1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002');
update public.user_email_accounts set status = 'connected'
where user_id in ('e1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000002');

do $$
begin
  if (select is_active from public.profiles where id = 'e1000000-0000-4000-8000-000000000001') is not false
    or (select is_active from public.profiles where id = 'e1000000-0000-4000-8000-000000000002') is not true then
    raise exception 'Reconnect should respect manual pause and resume a previously running agent';
  end if;
end
$$;

rollback;
