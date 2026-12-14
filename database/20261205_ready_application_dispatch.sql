begin;
set local lock_timeout = '5s';

create index if not exists job_applications_ready_ordinary_idx
  on public.job_applications (user_id, match_score desc nulls last, created_at, id)
  where status = 'approved' and sent_at is null and outreach_campaign_id is null;

create or replace view public.ready_application_profiles with (security_invoker = true) as
select p.* from public.profiles p
where p.is_active and p.account_status = 'active' and p.daily_email_limit > 0
  and exists (
    select 1 from public.user_email_accounts a
    where a.user_id = p.id and a.provider = 'gmail' and a.status = 'connected'
  )
  and exists (
    select 1 from public.job_applications j
    where j.user_id = p.id and j.status = 'approved'
      and j.sent_at is null and j.outreach_campaign_id is null
      and nullif(btrim(j.recruiter_email), '') is not null
      and nullif(btrim(j.email_body), '') is not null
  );

revoke all on public.ready_application_profiles from public, anon, authenticated;
grant select on public.ready_application_profiles to service_role;

notify pgrst, 'reload schema';
commit;
