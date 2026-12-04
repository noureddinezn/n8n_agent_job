begin;

set local lock_timeout = '5s';

alter table public.job_applications
  add column if not exists region text,
  add column if not exists company_website text;

alter table public.profiles
  alter column daily_email_limit set default 50;

do $$
declare
  constraint_row record;
begin
  for constraint_row in
    select conname, pg_get_expr(conbin, conrelid) as definition
    from pg_constraint
    where conrelid = 'public.profiles'::regclass and contype = 'c'
      and pg_get_expr(conbin, conrelid) ilike '%daily_email_limit%'
  loop
    execute format('alter table public.profiles drop constraint %I', constraint_row.conname);
    execute format(
      'alter table public.profiles add constraint %I check ((%s) and daily_email_limit between 0 and 50) not valid',
      constraint_row.conname, constraint_row.definition
    );
  end loop;
end $$;

with duplicate_groups as (
  select user_id, lower(trim(recruiter_email)) as email_key,
    (array_agg(id order by (status in ('sent','replied','applied')) desc,
      sent_at asc nulls last, created_at asc, id asc))[1] as keep_id
  from public.job_applications
  where recruiter_email is not null and trim(recruiter_email) <> ''
  group by user_id, lower(trim(recruiter_email))
  having count(*) > 1
)
delete from public.job_applications application
using duplicate_groups duplicates
where application.user_id = duplicates.user_id
  and lower(trim(application.recruiter_email)) = duplicates.email_key
  and application.id <> duplicates.keep_id;

create unique index if not exists job_applications_user_email_unique
  on public.job_applications (user_id, lower(trim(recruiter_email)))
  where recruiter_email is not null and trim(recruiter_email) <> '';

notify pgrst, 'reload schema';

commit;
