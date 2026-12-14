begin;
set local lock_timeout = '5s';
create table if not exists public.user_email_accounts (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 provider text not null default 'gmail' check (provider in ('gmail')),
 email_address text not null,
 status text not null default 'connected' check (status in ('connected','expired','revoked','error')),
 scopes text[] not null default '{}',
 access_token_enc text not null,
 refresh_token_enc text not null,
 token_expires_at timestamptz,
 key_version int not null default 1,
 last_error text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 constraint user_email_accounts_user_provider_email_key unique(user_id,provider,email_address)
);
create index if not exists user_email_accounts_user_id_idx on public.user_email_accounts(user_id);
alter table public.user_email_accounts enable row level security;
drop policy if exists user_email_accounts_owner_select on public.user_email_accounts;
create policy user_email_accounts_owner_select on public.user_email_accounts for select to authenticated using (auth.uid()=user_id);
drop policy if exists user_email_accounts_owner_delete on public.user_email_accounts;
create policy user_email_accounts_owner_delete on public.user_email_accounts for delete to authenticated using (auth.uid()=user_id);
drop policy if exists user_email_accounts_service_role_all on public.user_email_accounts;
create policy user_email_accounts_service_role_all on public.user_email_accounts for all to service_role using (true) with check (true);
revoke all on table public.user_email_accounts from anon, authenticated;
grant select (id, user_id, provider, email_address, status, scopes, token_expires_at, key_version, last_error, created_at, updated_at)
  on table public.user_email_accounts to authenticated;
grant delete on table public.user_email_accounts to authenticated;
grant all on table public.user_email_accounts to service_role;
notify pgrst, 'reload schema';
commit;
