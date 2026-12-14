begin;
set local lock_timeout = '5s';
create table if not exists public.companies (
 id uuid primary key default gen_random_uuid(), name text not null, email text not null, website text,
 industry text, city text, region text default 'Global', location text,
 source text default 'google_maps', external_place_id text,
 created_at timestamptz default now(), updated_at timestamptz default now()
);
create unique index if not exists companies_email_unique on public.companies (lower(trim(email)));
create index if not exists companies_region_industry_idx on public.companies (region, industry);
create index if not exists companies_city_idx on public.companies (city);
alter table public.job_applications add column if not exists company_id uuid references public.companies(id) on delete set null;
create index if not exists job_applications_user_company_idx on public.job_applications(user_id, company_id);
do $$
declare c record;
begin
 for c in select conname, pg_get_expr(conbin,conrelid) definition from pg_constraint
  where conrelid='public.job_applications'::regclass and contype='c' and conname='job_applications_source_check'
 loop
  if position('google_maps' in c.definition)=0 or position('csv_import' in c.definition)=0 then
   execute format('alter table public.job_applications drop constraint %I',c.conname);
   execute format('alter table public.job_applications add constraint %I check ((%s) or source in (''google_maps'',''csv_import'')) not valid',c.conname,c.definition);
  end if;
 end loop;
end $$;
insert into public.companies(name,email,website,industry,city,region,location,source,external_place_id)
select distinct on(lower(trim(recruiter_email))) coalesce(nullif(company_name,''),recruiter_email),trim(recruiter_email),
 company_website, null, null, coalesce(nullif(region,''),'Global'), null, coalesce(nullif(source,''),'google_maps'), null
from public.job_applications where recruiter_email is not null and trim(recruiter_email)<>''
order by lower(trim(recruiter_email)), (status in ('sent','replied','applied')) desc, sent_at asc nulls last, created_at asc, id asc
on conflict do nothing;
update public.job_applications a set company_id=c.id
from public.companies c where a.company_id is null and a.recruiter_email is not null
 and lower(trim(a.recruiter_email))=lower(trim(c.email));
alter table public.companies enable row level security;
drop policy if exists companies_authenticated_read on public.companies;
create policy companies_authenticated_read on public.companies for select to authenticated using (true);
drop policy if exists companies_service_role_all on public.companies;
create policy companies_service_role_all on public.companies for all to service_role using (true) with check (true);
alter table public.profiles enable row level security;
alter table public.job_applications enable row level security;
drop policy if exists profiles_owner_all on public.profiles;
create policy profiles_owner_all on public.profiles for all to authenticated using (auth.uid()=id) with check (auth.uid()=id);
drop policy if exists job_applications_owner_all on public.job_applications;
create policy job_applications_owner_all on public.job_applications for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id);
notify pgrst, 'reload schema';
commit;
