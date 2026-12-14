begin;

insert into auth.users (id, email) values
  ('e2000000-0000-4000-8000-000000000001', 'campaign-owner@example.invalid'),
  ('e2000000-0000-4000-8000-000000000002', 'campaign-other@example.invalid'),
  ('e2000000-0000-4000-8000-000000000003', 'campaign-admin@example.invalid');
insert into public.user_email_accounts (user_id, email_address, access_token_enc, refresh_token_enc) values
  ('e2000000-0000-4000-8000-000000000001', 'owner@example.invalid', 'fixture', 'fixture'),
  ('e2000000-0000-4000-8000-000000000002', 'other@example.invalid', 'fixture', 'fixture');
update public.profiles set account_status = 'active', daily_email_limit = 10
where id::text like 'e2000000-0000-4000-8000-00000000000%';
update public.profiles set role = 'admin' where id = 'e2000000-0000-4000-8000-000000000003';

set local role authenticated;
select set_config('request.jwt.claim.sub', 'e2000000-0000-4000-8000-000000000001', true);
do $$
declare
  result jsonb;
begin
  result := public.start_outreach_campaign('Fixture campaign', 'Application for {{company}}', 'Hello {{company}}, I am {{full_name}}.', 10,
    '[{"name":"First","email":"first@example.invalid"},{"name":"Second","email":"second@example.invalid"},{"name":"Duplicate","email":"FIRST@example.invalid"},{"name":"Invalid","email":"name@example.invalid,second@example.invalid"}]', true);
  if result->>'imported' <> '2' or result->>'skipped' <> '2' then raise exception 'Unexpected import results'; end if;
  if (select queued from public.my_outreach_campaigns() where id = (result->>'id')::uuid) <> 2 then
    raise exception 'Recipients were not queued for the owner';
  end if;
  if not exists (select 1 from public.job_applications where outreach_campaign_id = (result->>'id')::uuid
    and email_body like 'Subject: Application for Second%Hello Second%') then
    raise exception 'Templates were not rendered';
  end if;
  perform set_config('regression.campaign_id', result->>'id', true);
end
$$;

select set_config('request.jwt.claim.sub', 'e2000000-0000-4000-8000-000000000002', true);
do $$
begin
  if exists(select 1 from public.my_outreach_campaigns()) or public.set_outreach_campaign_paused(
    current_setting('regression.campaign_id')::uuid, true) then raise exception 'Another owner accessed the campaign'; end if;
  begin
    perform public.outreach_admin_dashboard();
    raise exception 'Non-admin accessed platform metrics';
  exception when insufficient_privilege then null;
  end;
end
$$;

select set_config('request.jwt.claim.sub', 'e2000000-0000-4000-8000-000000000003', true);
do $$
declare
  result jsonb;
begin
  if exists(select 1 from public.my_outreach_campaigns()) or exists(
    select 1 from public.job_applications where outreach_campaign_id = current_setting('regression.campaign_id')::uuid) then
    raise exception 'Admin can read private campaign rows';
  end if;
  result := public.outreach_admin_dashboard('{"paused":false,"minimum_interval_minutes":15,"daily_cap":50}');
  if result->>'minimum_interval_minutes' <> '15' or result ? 'users' then raise exception 'Unsafe or incomplete admin summary'; end if;
end
$$;
reset role;

set local role service_role;
do $$
declare
  job_id uuid;
  updated integer;
begin
  select id into strict job_id from public.outreach_dispatch_jobs
    where outreach_campaign_id = current_setting('regression.campaign_id')::uuid;
  update public.job_applications set sent_at = clock_timestamp() where id = job_id;
  get diagnostics updated = row_count;
  if updated <> 1 then raise exception 'First send could not be reserved'; end if;
  update public.job_applications set sent_at = clock_timestamp()
    where outreach_campaign_id = current_setting('regression.campaign_id')::uuid and id <> job_id;
  get diagnostics updated = row_count;
  if updated <> 0 or exists(select 1 from public.outreach_dispatch_jobs where user_id = 'e2000000-0000-4000-8000-000000000001') then
    raise exception 'Pacing allowed another send before the gap';
  end if;
  update public.outreach_sender_pacing set next_send_at = now() - interval '1 minute'
    where user_id = 'e2000000-0000-4000-8000-000000000001';
  update public.outreach_platform_settings set paused = true;
  update public.job_applications set sent_at = clock_timestamp()
    where outreach_campaign_id = current_setting('regression.campaign_id')::uuid and id <> job_id;
  get diagnostics updated = row_count;
  if updated <> 0 then raise exception 'Global pause was bypassed'; end if;
end
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'e2000000-0000-4000-8000-000000000002', true);
do $$
declare
  result jsonb;
  rows jsonb;
begin
  select jsonb_agg(jsonb_build_object('name', 'Company ' || n, 'email', 'campaign-' || n || '@example.invalid'))
  into rows from generate_series(1, 100) as n;
  result := public.start_outreach_campaign('100 recipients', 'Application', 'Hello {{company}}.', 10, rows, true);
  if result->>'imported' <> '100' or result->>'skipped' <> '0' then
    raise exception 'The 100-row import did not queue every valid contact';
  end if;
  if not public.set_outreach_campaign_paused((result->>'id')::uuid, true) then
    raise exception 'Campaign owner could not pause their own campaign';
  end if;
end
$$;

rollback;
