begin;
set local lock_timeout = '5s';

alter table public.profiles
  alter column min_match_score set default 50;

notify pgrst, 'reload schema';
commit;
