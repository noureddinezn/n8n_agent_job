begin;
set local lock_timeout = '5s';

create or replace function public.import_companies(p_rows jsonb)
returns integer
language sql
security invoker
set search_path = ''
as $$
  with inserted as (
    insert into public.companies (name, email, website, city, location, industry, source)
    select row.name, row.email, row.website, row.city, row.location, row.industry, 'csv_import'
    from pg_catalog.jsonb_to_recordset(p_rows) as row (
      name text, email text, website text, city text, location text, industry text
    )
    on conflict do nothing
    returning 1
  )
  select count(*)::integer from inserted
$$;

revoke all on function public.import_companies(jsonb) from public, anon, authenticated;
grant execute on function public.import_companies(jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
