-- The existing four-person table by the bar (10) is not a stool.
insert into public.dining_tables(id,zone,seats)
values (12,'Barra',1),(13,'Barra',1),(14,'Barra',1);
insert into public.table_orders(table_id) values(12),(13),(14);

alter table public.table_orders add column bar_seats int[] not null default '{}';
alter table public.visits add column bar_seats int[] not null default '{}';
alter table public.order_cancellations add column bar_seats int[] not null default '{}';

-- One unique claim per physical seat. Only the chosen leader holds a bill.
create table private.bar_claims (
  seat int primary key check(seat between 12 and 14),
  leader int not null check(leader between 12 and 14)
);
alter table private.bar_claims enable row level security;
revoke all on private.bar_claims from public,anon,authenticated;

create function private.bar_lifecycle() returns trigger language plpgsql set search_path=''
as $$
begin
  if new.opened_at is not null then
    if old.opened_at is null then
      select array_agg(seat order by seat) into new.bar_seats
      from private.bar_claims where leader=new.table_id;
      if new.bar_seats is null or not (new.table_id=any(new.bar_seats)) then
        raise exception 'Selecciona los puestos disponibles de la barra antes de guardar';
      end if;
    end if;
    if new.guests<>cardinality(new.bar_seats) then
      raise exception 'Cada puesto de barra admite un comensal';
    end if;
  elsif old.opened_at is not null then
    -- Visits/cancellations already captured the group before the order reset.
    delete from private.bar_claims where leader=old.table_id;
    update public.table_orders set version=version+1
      where table_id=any(old.bar_seats) and table_id<>old.table_id;
    new.bar_seats:='{}';
  end if;
  return new;
end $$;
create trigger bar_lifecycle before update of opened_at,guests on public.table_orders
  for each row when(new.table_id between 12 and 14) execute function private.bar_lifecycle();

create function private.bar_receipt() returns trigger language plpgsql set search_path=''
as $$
begin
  select bar_seats into strict new.bar_seats from public.table_orders where table_id=new.table_id;
  return new;
end $$;
create trigger bar_receipt before insert on public.visits
  for each row when(new.table_id between 12 and 14) execute function private.bar_receipt();
create trigger bar_cancellation before insert on public.order_cancellations
  for each row when(new.table_id between 12 and 14) execute function private.bar_receipt();
revoke all on function private.bar_receipt(),private.bar_lifecycle() from public,anon,authenticated;

-- Creation only. Later edits, deliveries, cancellations and payments use the
-- regular RPCs with the leader ID. A stale client cannot open an unclaimed seat.
create function public.update_bar_order(p_table_id int,p_version bigint,p_guests int,
 p_items jsonb,p_expected_total bigint,p_seat_versions jsonb)
returns public.table_orders language plpgsql security definer set search_path=''
as $$
declare
  selected int[];
  actual jsonb;
  result public.table_orders;
begin
  perform pg_advisory_xact_lock_shared(887041,2);
  perform private.cash_operator();
  if p_table_id is null or p_table_id not between 12 and 14 or p_guests is null
    or p_guests not between 1 and 3 or p_expected_total is null
    or jsonb_typeof(p_seat_versions) is distinct from 'object' then
    raise exception 'Selección de barra inválida';
  end if;
  select array_agg(id::int order by id) into selected from public.dining_tables
    where id between 12 and 14 and p_seat_versions ? id::text;
  if cardinality(selected) is distinct from p_guests or not (p_table_id=any(selected)) then
    raise exception 'Selecciona un puesto por comensal e incluye el puesto inicial';
  end if;
  -- NOWAIT avoids a lock cycle with checkout, which already owns its leader.
  perform 1 from public.table_orders where table_id=any(selected) order by table_id for update nowait;
  select jsonb_object_agg(table_id,version) into actual from public.table_orders
    where table_id=any(selected) and opened_at is null;
  if actual is distinct from p_seat_versions or exists(
     select from private.bar_claims where seat=any(selected)) then
    raise exception 'Los puestos cambiaron. Actualiza la barra.' using errcode='40001';
  end if;
  insert into private.bar_claims(seat,leader) select unnest(selected),p_table_id;
  update public.table_orders set version=version+1 where table_id=any(selected) and table_id<>p_table_id;
  result:=private.update_order(p_table_id,p_version,'save',p_guests,p_items,p_expected_total);
  return result;
exception when lock_not_available or unique_violation then
  raise exception 'La barra cambió. Actualiza los puestos.' using errcode='40001';
end $$;
revoke all on function public.update_bar_order(int,bigint,int,jsonb,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.update_bar_order(int,bigint,int,jsonb,bigint,jsonb) to authenticated;
