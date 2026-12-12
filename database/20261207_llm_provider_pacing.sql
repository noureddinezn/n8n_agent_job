begin;
set local lock_timeout = '5s';

create table if not exists public.llm_provider_pacing (
  provider text primary key check (provider in ('gemini', 'openrouter', 'nvidia', 'openai')),
  next_request_at timestamptz not null default '-infinity',
  blocked_until timestamptz not null default '-infinity'
);

alter table public.llm_provider_pacing enable row level security;
revoke all on public.llm_provider_pacing from public, anon, authenticated;
grant select, insert, update on public.llm_provider_pacing to service_role;

create or replace function public.claim_llm_provider(p_provider text, p_interval_ms integer)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_ready_at timestamptz;
  v_now timestamptz;
begin
  if p_interval_ms is null or p_interval_ms not between 0 and 60000 then
    raise exception 'Invalid LLM provider interval';
  end if;

  insert into public.llm_provider_pacing (provider) values (p_provider)
  on conflict (provider) do nothing;

  select greatest(next_request_at, blocked_until) into v_ready_at
  from public.llm_provider_pacing where provider = p_provider for update;
  v_now := clock_timestamp();

  if v_ready_at > v_now then
    return ceil(extract(epoch from v_ready_at - v_now))::integer;
  end if;

  if p_interval_ms > 0 then
    update public.llm_provider_pacing
    set next_request_at = v_now + p_interval_ms * interval '1 millisecond'
    where provider = p_provider;
  end if;
  return 0;
end;
$$;

create or replace function public.cooldown_llm_provider(p_provider text, p_seconds integer)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_seconds is null or p_seconds < 1 then
    raise exception 'Invalid LLM provider cooldown';
  end if;

  insert into public.llm_provider_pacing (provider, blocked_until)
  values (p_provider, clock_timestamp() + p_seconds * interval '1 second')
  on conflict (provider) do update
  set blocked_until = greatest(public.llm_provider_pacing.blocked_until, excluded.blocked_until);
end;
$$;

revoke all on function public.claim_llm_provider(text, integer) from public, anon, authenticated;
revoke all on function public.cooldown_llm_provider(text, integer) from public, anon, authenticated;
grant execute on function public.claim_llm_provider(text, integer) to service_role;
grant execute on function public.cooldown_llm_provider(text, integer) to service_role;

notify pgrst, 'reload schema';
commit;
