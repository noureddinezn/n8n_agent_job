begin;

alter table public.profiles
  add column if not exists avatar_url text,
  add column if not exists job_title text,
  add column if not exists whatsapp_number text,
  add column if not exists instagram_url text,
  add column if not exists github_url text,
  add column if not exists linkedin_url text,
  add column if not exists portfolio_url text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-avatars', 'profile-avatars', true, 2097152, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from storage.buckets
    where id = 'profile-avatars' and name = id and public is true
      and file_size_limit = 2097152
      and allowed_mime_types @> array['image/jpeg', 'image/png']
      and allowed_mime_types <@ array['image/jpeg', 'image/png']
  ) then
    raise exception 'An incompatible profile-avatars bucket already exists';
  end if;
end
$$;

-- The public download route serves photos. Direct Storage operations remain owner-scoped.
drop policy if exists signature_avatar_owner_boundary on storage.objects;
create policy signature_avatar_owner_boundary on storage.objects
  as restrictive for all to public
  using (bucket_id <> 'profile-avatars' or name = (select auth.uid())::text || '/avatar')
  with check (bucket_id <> 'profile-avatars' or name = (select auth.uid())::text || '/avatar');

drop policy if exists signature_avatar_read_own on storage.objects;
create policy signature_avatar_read_own on storage.objects
  for select to authenticated
  using (bucket_id = 'profile-avatars' and name = (select auth.uid())::text || '/avatar');

drop policy if exists signature_avatar_insert_own on storage.objects;
create policy signature_avatar_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'profile-avatars' and name = (select auth.uid())::text || '/avatar');

drop policy if exists signature_avatar_replace_own on storage.objects;
create policy signature_avatar_replace_own on storage.objects
  for update to authenticated
  using (bucket_id = 'profile-avatars' and name = (select auth.uid())::text || '/avatar')
  with check (bucket_id = 'profile-avatars' and name = (select auth.uid())::text || '/avatar');

notify pgrst, 'reload schema';

commit;
