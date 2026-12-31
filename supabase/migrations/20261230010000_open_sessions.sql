create function public.has_open_session()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.sessions as session
    where session.id = (auth.jwt() ->> 'session_id')::uuid
      and session.user_id = auth.uid()
      and (session.not_after is null or session.not_after > now())
  );
$$;

revoke all on function public.has_open_session() from public, anon, authenticated;
grant execute on function public.has_open_session() to authenticated;

alter policy "The account reads its own operations"
  on public.command_batches
  using (
    account_id = (select auth.uid())
    and (select public.has_open_session())
  );

alter policy "The account reads its own devices"
  on public.devices
  using (
    account_id = (select auth.uid())
    and (select public.has_open_session())
  );

create or replace function public.take_account_turn()
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  account uuid := auth.uid();
begin
  if account is null then
    raise exception 'A business session is required' using errcode = '42501';
  end if;
  if not public.has_open_session() then
    raise exception 'The business session was closed' using errcode = 'PT401';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text, 0));
  return account;
end;
$$;
