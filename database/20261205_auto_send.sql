begin;
set local lock_timeout = '5s';

alter table public.profiles
  add column if not exists auto_send boolean not null default false;

notify pgrst, 'reload schema';
commit;
