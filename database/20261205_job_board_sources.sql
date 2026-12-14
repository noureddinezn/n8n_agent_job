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

  if current_source_check is not null then
    if position('stagiaires_ma' in current_source_check) = 0 then
      alter table public.job_applications drop constraint job_applications_source_check;
      execute format(
        'alter table public.job_applications add constraint job_applications_source_check
         check ((%s) or source in (%L, %L, %L, %L, %L, %L, %L, %L)) not valid',
        current_source_check, 'greenhouse', 'lever', 'rekrute', 'emploi_ma',
        'stagiaires_ma', 'anapec', 'linkedin', 'indeed'
      );
    end if;
  end if;
end
$$;

commit;
