begin;
set local lock_timeout = '5s';

do $$
declare
  current_source_check text;
begin
  select pg_get_expr(conbin, conrelid) into current_source_check
  from pg_constraint
  where conrelid = 'public.job_applications'::regclass
    and contype = 'c'
    and conname = 'job_applications_source_check';

  if current_source_check is not null
    and not (current_source_check like all (array[
      '%''dreamjob''%', '%''wuzzuf''%', '%''keejob''%', '%''emploitic''%',
      '%''bayt''%', '%''gulftalent''%', '%''free_work''%', '%''hellowork''%',
      '%''wellfound''%', '%''careers24''%', '%''weworkremotely''%'
    ])) then
    alter table public.job_applications drop constraint job_applications_source_check;
    execute format(
      'alter table public.job_applications add constraint job_applications_source_check
       check ((%s) or source in (
         ''dreamjob'', ''wuzzuf'', ''keejob'', ''emploitic'', ''bayt'',
         ''gulftalent'', ''free_work'', ''hellowork'', ''wellfound'', ''careers24'',
         ''weworkremotely''
       )) not valid',
      current_source_check
    );
  end if;
end
$$;

notify pgrst, 'reload schema';
commit;
