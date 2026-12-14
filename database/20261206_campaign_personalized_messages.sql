begin;
set local lock_timeout = '5s';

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
      left(btrim(row->>'website'), 1000) as website,
      nullif(btrim(row->>'subject'), '') as recipient_subject,
      nullif(btrim(row->>'message'), '') as recipient_message
    from jsonb_array_elements(p_rows) as row
    where jsonb_typeof(row) = 'object'
      and nullif(btrim(row->>'name'), '') is not null and (row->>'name') !~ '[[:cntrl:]]'
      and length(btrim(row->>'email')) <= 254
      and btrim(row->>'email') ~* '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$'
      and (
        not (row ? 'subject' or row ? 'message')
        or (jsonb_typeof(row->'subject') = 'string' and jsonb_typeof(row->'message') = 'string'
          and length(btrim(row->>'subject')) between 1 and 170
          and (row->>'subject') !~ '[[:cntrl:]]'
          and length(btrim(row->>'message')) between 1 and 5000)
      )
  ), distinct_contacts as (
    select distinct on (email) company, email, recipient_subject, recipient_message,
      case when website ~* '^https?://[a-z0-9.-]+([/?#][^[:space:]]*)?$' then website end as website
    from clean order by email, company, website, recipient_subject, recipient_message
  ), rendered as (
    select company, email, website,
      coalesce(recipient_subject, left(replace(replace(btrim(p_subject), '{{company}}', company), '{{full_name}}',
        regexp_replace(sender_name, '[[:cntrl:]]', '', 'g')), 255)) as rendered_subject,
      coalesce(recipient_message, replace(replace(btrim(p_message), '{{company}}', company), '{{full_name}}', sender_name)) as rendered_message
    from distinct_contacts
  )
  insert into public.job_applications (
    user_id, outreach_campaign_id, external_job_id, company_name, job_title, job_url, company_website,
    recruiter_email, source, status, email_subject, email_body
  )
  select owner_id, campaign_id, 'excel:' || md5(email), company, 'Spontaneous application',
    website, website, email, 'csv_import', 'approved',
    rendered_subject, 'Subject: ' || rendered_subject || E'\n\n' || rendered_message
  from rendered
  on conflict do nothing;
  get diagnostics imported = row_count;
  if imported = 0 then
    delete from public.outreach_campaigns where id = campaign_id;
    campaign_id := null;
  end if;
  return jsonb_build_object('id', campaign_id, 'imported', imported, 'skipped', jsonb_array_length(p_rows) - imported);
end
$$;

notify pgrst, 'reload schema';
commit;
