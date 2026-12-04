begin;

set local lock_timeout = '5s';

alter table public.profiles
  add column if not exists spontaneous_search_queries text[] not null default '{}',
  add column if not exists follow_up_enabled boolean not null default true,
  add column if not exists follow_up_delay_days integer not null default 4,
  add column if not exists max_follow_ups integer not null default 1;

alter table public.job_applications
  add column if not exists gmail_thread_id text,
  add column if not exists gmail_message_id text,
  add column if not exists replied_at timestamptz,
  add column if not exists follow_up_claimed_at timestamptz;

do $$
declare
  previous_source_check text;
begin
  if not exists (
    select 1 from pg_attribute
    where attrelid = 'public.job_applications'::regclass
      and attname = 'follow_up_count' and not attisdropped
  ) then
    alter table public.job_applications add column follow_up_count integer not null default 0;
    if exists (
      select 1 from pg_attribute
      where attrelid = 'public.job_applications'::regclass
        and attname = 'followup_count' and not attisdropped
    ) then
      execute 'update public.job_applications set follow_up_count = followup_count where followup_count > 0';
    end if;
  end if;

  if not exists (
    select 1 from pg_attribute
    where attrelid = 'public.job_applications'::regclass
      and attname = 'last_follow_up_at' and not attisdropped
  ) then
    alter table public.job_applications add column last_follow_up_at timestamptz;
    if exists (
      select 1 from pg_attribute
      where attrelid = 'public.job_applications'::regclass
        and attname = 'last_followup_at' and not attisdropped
    ) then
      execute 'update public.job_applications set last_follow_up_at = last_followup_at where last_followup_at is not null';
    end if;
  end if;

  select pg_get_expr(conbin, conrelid) into previous_source_check
  from pg_constraint
  where conrelid = 'public.job_applications'::regclass
    and conname = 'job_applications_source_check' and contype = 'c';

  if previous_source_check is not null
     and strpos(previous_source_check, quote_literal('google_maps')) = 0 then
    alter table public.job_applications drop constraint job_applications_source_check;
    execute format(
      'alter table public.job_applications add constraint job_applications_source_check check ((%s) or source = %L) not valid',
      previous_source_check, 'google_maps'
    );
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
