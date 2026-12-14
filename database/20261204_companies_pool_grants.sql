begin;
set local lock_timeout = '5s';
revoke insert, update, delete, truncate, references, trigger on table public.companies from authenticated, anon;
grant select on table public.companies to authenticated;
grant all on table public.companies to service_role;
commit;
