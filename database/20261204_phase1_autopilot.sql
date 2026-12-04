begin;

alter table public.profiles
  add column if not exists github_url text,
  add column if not exists linkedin_url text,
  add column if not exists portfolio_url text,
  add column if not exists auto_apply_enabled boolean not null default false,
  add column if not exists auto_apply_min_score integer not null default 75;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_auto_apply_min_score_range_check'
  ) then
    alter table public.profiles add constraint profiles_auto_apply_min_score_range_check
      check (auto_apply_min_score between 0 and 100) not valid;
  end if;
end
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('candidate-cvs', 'candidate-cvs', false, 6291456, array['application/pdf'])
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'candidate-cvs' and name = id and public is false
      and file_size_limit = 6291456
      and allowed_mime_types = array['application/pdf']
  ) then
    raise exception 'An incompatible candidate-cvs bucket already exists';
  end if;
end
$$;

-- Limit even existing permissive policies for this bucket. Other buckets keep their rules.
drop policy if exists phase1_cv_owner_boundary on storage.objects;
create policy phase1_cv_owner_boundary on storage.objects
  as restrictive for all to public
  using (bucket_id <> 'candidate-cvs' or name = (select auth.uid())::text || '/cv.pdf')
  with check (bucket_id <> 'candidate-cvs' or name = (select auth.uid())::text || '/cv.pdf');

drop policy if exists phase1_cv_read_own on storage.objects;
create policy phase1_cv_read_own on storage.objects
  for select to authenticated
  using (bucket_id = 'candidate-cvs' and name = (select auth.uid())::text || '/cv.pdf');

drop policy if exists phase1_cv_insert_own on storage.objects;
create policy phase1_cv_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'candidate-cvs' and name = (select auth.uid())::text || '/cv.pdf');

drop policy if exists phase1_cv_replace_own on storage.objects;
create policy phase1_cv_replace_own on storage.objects
  for update to authenticated
  using (bucket_id = 'candidate-cvs' and name = (select auth.uid())::text || '/cv.pdf')
  with check (bucket_id = 'candidate-cvs' and name = (select auth.uid())::text || '/cv.pdf');

notify pgrst, 'reload schema';

commit;
