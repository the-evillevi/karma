create table public.command_batches (
  server_seq bigint generated always as identity primary key,
  account_id uuid not null references auth.users (id),
  command_id text not null check (command_id <> ''),
  device_id text not null check (device_id <> ''),
  batch jsonb not null,
  received_at timestamptz not null default now(),
  unique (account_id, command_id)
);

create table public.devices (
  account_id uuid not null references auth.users (id),
  device_id text not null check (device_id not in ('', 'dev-unknown')),
  ordinal integer not null check (ordinal > 0),
  letter text not null check (letter ~ '^[A-Z]+$'),
  registered_at timestamptz not null default now(),
  primary key (account_id, device_id),
  unique (account_id, ordinal),
  unique (account_id, letter)
);

alter table public.command_batches enable row level security;
alter table public.devices enable row level security;

revoke all on public.command_batches, public.devices from public, anon, authenticated;
grant select on public.command_batches, public.devices to authenticated;

create policy "The account reads its own operations"
  on public.command_batches for select to authenticated
  using (account_id = (select auth.uid()));

create policy "The account reads its own devices"
  on public.devices for select to authenticated
  using (account_id = (select auth.uid()));

create function public.take_account_turn()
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
  perform pg_advisory_xact_lock(hashtextextended(account::text, 0));
  return account;
end;
$$;

create function public.push_batch(batch jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := public.take_account_turn();
  stored jsonb;
begin
  select existing.batch into stored
  from public.command_batches as existing
  where existing.account_id = account
    and existing.command_id = push_batch.batch ->> 'commandId';

  if found then
    return case when stored = push_batch.batch then 'duplicate' else 'conflict' end;
  end if;

  insert into public.command_batches (account_id, command_id, device_id, batch)
  values (
    account,
    push_batch.batch ->> 'commandId',
    push_batch.batch ->> 'deviceId',
    push_batch.batch
  );
  return 'accepted';
end;
$$;

create function public.folio_letter(ordinal integer)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  remaining integer := ordinal;
  letters text := '';
begin
  while remaining > 0 loop
    letters := chr(65 + (remaining - 1) % 26) || letters;
    remaining := (remaining - 1) / 26;
  end loop;
  return letters;
end;
$$;

create function public.register_device(device_id text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  account uuid := public.take_account_turn();
  assigned text;
  next_ordinal integer;
begin
  select device.letter into assigned
  from public.devices as device
  where device.account_id = account
    and device.device_id = register_device.device_id;

  if found then
    return assigned;
  end if;

  select coalesce(max(device.ordinal), 0) + 1 into next_ordinal
  from public.devices as device
  where device.account_id = account;

  insert into public.devices (account_id, device_id, ordinal, letter)
  values (
    account,
    register_device.device_id,
    next_ordinal,
    public.folio_letter(next_ordinal)
  )
  returning letter into assigned;
  return assigned;
end;
$$;

revoke all on function
  public.take_account_turn(),
  public.folio_letter(integer),
  public.push_batch(jsonb),
  public.register_device(text)
from public, anon, authenticated;

grant execute on function
  public.push_batch(jsonb),
  public.register_device(text)
to authenticated;
