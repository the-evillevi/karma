create function public.batches_after(after_seq bigint, page_size integer)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  page jsonb;
  found_rows integer;
begin
  if not public.has_open_session() then
    raise exception 'The business session was closed' using errcode = 'PT401';
  end if;

  select
    count(*),
    coalesce(
      jsonb_agg(
        jsonb_build_object('serverSeq', next.server_seq, 'batch', next.batch)
        order by next.server_seq
      ) filter (where next.place <= page_size),
      '[]'::jsonb
    )
  into found_rows, page
  from (
    select
      stored.server_seq,
      stored.batch,
      row_number() over (order by stored.server_seq) as place
    from public.command_batches as stored
    where stored.account_id = auth.uid()
      and stored.server_seq > after_seq
    order by stored.server_seq
    limit page_size + 1
  ) as next;

  return jsonb_build_object('batches', page, 'hasMore', found_rows > page_size);
end;
$$;

create index command_batches_by_account
  on public.command_batches (account_id, server_seq);

revoke all on function public.batches_after(bigint, integer)
from public, anon, authenticated;
grant execute on function public.batches_after(bigint, integer) to authenticated;

create function public.announce_batch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('serverSeq', new.server_seq),
    'batch-stored',
    'operations:' || new.account_id::text,
    true
  );
  return null;
end;
$$;

revoke all on function public.announce_batch() from public, anon, authenticated;

create trigger announce_batch
  after insert on public.command_batches
  for each row execute function public.announce_batch();

create policy "The account hears its own operations"
  on realtime.messages for select to authenticated
  using (
    extension = 'broadcast'
    and (select realtime.topic()) = 'operations:' || (select auth.uid())::text
    and (select public.has_open_session())
  );
