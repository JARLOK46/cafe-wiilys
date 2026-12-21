-- A move keeps the original opening and round clocks. For occupancy only,
-- store finished intervals and the start of the current one (null = opened_at).
alter table public.table_orders
  add column table_stays jsonb not null default '[]',
  add column current_table_since timestamptz;
alter table public.visits
  add column table_stays jsonb not null default '[]',
  add column current_table_since timestamptz;
alter table public.order_cancellations
  add column table_stays jsonb not null default '[]',
  add column current_table_since timestamptz;

create table public.order_moves (
  id uuid primary key default gen_random_uuid(),
  from_table smallint not null references public.dining_tables(id),
  to_table smallint not null references public.dining_tables(id),
  from_version bigint not null,
  to_version bigint not null,
  opened_at timestamptz not null,
  moved_at timestamptz not null,
  moved_by_id uuid not null,
  moved_by text not null,
  unique(from_table,from_version),
  unique(to_table,to_version),
  check(from_table between 1 and 11 and to_table between 1 and 11 and from_table<>to_table)
);
alter table public.order_moves enable row level security;
revoke all on public.order_moves from public,anon,authenticated;
grant select on public.order_moves to authenticated;
create policy admin_moves on public.order_moves for select to authenticated
  using ((select private.is_admin()));

create function private.table_stay_snapshot() returns trigger language plpgsql set search_path=''
as $$
begin
  if tg_table_name='table_orders' then
    new.table_stays:='[]';
    new.current_table_since:=null;
  else
    select table_stays,current_table_since into strict new.table_stays,new.current_table_since
      from public.table_orders where table_id=new.table_id;
  end if;
  return new;
end $$;
revoke all on function private.table_stay_snapshot() from public,anon,authenticated;
create trigger clear_table_stays before update of opened_at on public.table_orders
  for each row when (new.opened_at is null) execute function private.table_stay_snapshot();
create trigger visit_table_stays before insert on public.visits
  for each row execute function private.table_stay_snapshot();
create trigger cancelled_table_stays before insert on public.order_cancellations
  for each row execute function private.table_stay_snapshot();

-- Only a transfer opens a previously idle row with current_table_since set.
-- Its already validated terms (including delivered ones) must not be treated
-- as a fresh order or delivery. Clients cannot write table_orders directly.
create or replace trigger order_strengths before update of items,delivered_items on public.table_orders
  for each row when(old.opened_at is not null or new.current_table_since is null)
  execute function private.order_strengths();

create function public.move_order(p_from_table int,p_to_table int,p_from_version bigint,p_to_version bigint)
returns setof public.table_orders language plpgsql security definer set search_path=''
as $$
declare
  person text;
  src public.table_orders;
  dst public.table_orders;
  moved timestamptz;
begin
  perform pg_advisory_xact_lock_shared(887041,2);
  person:=private.cash_operator();
  if p_from_table is null or p_to_table is null or p_from_table=p_to_table
    or p_from_table not between 1 and 11 or p_to_table not between 1 and 11 then
    raise exception 'Elige dos mesas distintas fuera de la barra';
  end if;
  -- Lock both fixed rows in ID order, including for competing reverse moves.
  perform 1 from public.table_orders where table_id in (p_from_table,p_to_table)
    order by table_id for update;
  select * into strict src from public.table_orders where table_id=p_from_table;
  select * into strict dst from public.table_orders where table_id=p_to_table;
  if src.version is distinct from p_from_version or dst.version is distinct from p_to_version then
    raise exception 'Las mesas cambiaron. Actualiza el plano.' using errcode='40001';
  end if;
  if src.opened_at is null or src.items='{}' then raise exception 'La mesa de origen está libre'; end if;
  if dst.opened_at is not null or dst.items<>'{}' or exists(
    select from private.order_allocations where table_id=p_to_table
  ) then raise exception 'La mesa de destino está ocupada'; end if;

  moved:=clock_timestamp();
  insert into public.order_moves(from_table,to_table,from_version,to_version,opened_at,moved_at,moved_by_id,moved_by)
    values(src.table_id,dst.table_id,src.version,dst.version,src.opened_at,moved,auth.uid(),person);
  update private.order_allocations set table_id=p_to_table where table_id=p_from_table;
  update public.table_orders set
    version=dst.version+1, guests=src.guests, items=src.items, delivered_items=src.delivered_items,
    total=src.total, unit_prices=src.unit_prices, opened_at=src.opened_at,
    ordered_at=src.ordered_at, ordered_by=src.ordered_by, delivered_at=src.delivered_at,
    previous_delivery_at=src.previous_delivery_at, previous_ordered_at=src.previous_ordered_at,
    strengths=src.strengths, delivered_strengths=src.delivered_strengths,
    table_stays=src.table_stays || jsonb_build_array(jsonb_build_object(
      'table_id',src.table_id,'started_at',coalesce(src.current_table_since,src.opened_at),'ended_at',moved)),
    current_table_since=moved
    where table_id=p_to_table;
  update public.table_orders set version=src.version+1, guests=0, items='{}', delivered_items='{}',
    total=0, unit_prices=null, opened_at=null, ordered_at=null, ordered_by=null,
    delivered_at=null, previous_delivery_at=null, previous_ordered_at=null,
    strengths='{}', delivered_strengths='{}'
    where table_id=p_from_table;

  -- Share the cron gate. Rewrite only this episode's keys, retaining alert
  -- IDs, creation times and push attempts. Escalations remain separate events.
  perform pg_advisory_xact_lock(887041,3);
  update private.alerts a set table_id=p_to_table,
    source=replace(a.source,concat(':',p_from_table,':'),concat(':',p_to_table,':')),
    message=d.zone||substr(a.message,length(s.zone)+1)
    from public.dining_tables s,public.dining_tables d
    where s.id=p_from_table and d.id=p_to_table and a.target='table' and a.table_id=p_from_table
      and (a.source=concat('stay:',p_from_table,':',extract(epoch from src.opened_at))
        or a.source like concat('wait:',p_from_table,':',extract(epoch from src.ordered_at),':%'));

  return query select * from public.table_orders where table_id in (p_from_table,p_to_table) order by table_id;
end $$;
revoke all on function public.move_order(int,int,bigint,bigint) from public,anon,authenticated;
grant execute on function public.move_order(int,int,bigint,bigint) to authenticated;
