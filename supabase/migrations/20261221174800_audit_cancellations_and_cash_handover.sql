-- Cancelled orders are audit events, never sales. Keep a snapshot independent
-- of future changes to recipes, menu names, prices and staff profiles.
create table public.order_cancellations (
  id uuid primary key default gen_random_uuid(),
  table_id smallint not null references public.dining_tables(id),
  version bigint not null,
  cancelled_at timestamptz not null default clock_timestamp(),
  cancelled_by_id uuid not null,
  cancelled_by text not null,
  reason text not null check(char_length(reason) between 1 and 500),
  opened_at timestamptz not null,
  ordered_at timestamptz,
  ordered_by text,
  last_delivery_at timestamptz,
  guests integer not null,
  total bigint not null,
  items jsonb not null,
  delivered_items jsonb not null,
  unit_prices jsonb,
  product_names jsonb not null,
  inventory jsonb not null,
  unique(table_id,version)
);
create index cancellation_history on public.order_cancellations(cancelled_at desc);
alter table public.order_cancellations enable row level security;
revoke all on public.order_cancellations from public,anon,authenticated;
grant select on public.order_cancellations to authenticated;
create policy cancellation_history_admin on public.order_cancellations for select to authenticated
  using ((select private.is_admin()));

create function public.cancel_order(p_table_id int,p_version bigint,p_reason text)
returns public.table_orders language plpgsql security definer set search_path=''
as $$
declare
  person text;
  o public.table_orders;
  detail jsonb;
  names jsonb;
begin
  perform pg_advisory_xact_lock_shared(887041,2);
  person:=private.cash_operator();
  if coalesce(length(trim(p_reason)),0) not between 1 and 500 or p_reason !~ '[^[:space:]]' then
    raise exception 'Escribe el motivo de cancelación (hasta 500 caracteres)';
  end if;
  select * into o from public.table_orders where table_id=p_table_id for update;
  if not found then raise exception 'Mesa inexistente'; end if;
  if o.version is distinct from p_version then
    raise exception 'La mesa cambió. Actualiza el pedido.' using errcode='40001';
  end if;
  if o.opened_at is null then raise exception 'Mesa libre'; end if;
  if (o.delivered_items<>'{}'::jsonb or o.delivered_at is not null or o.previous_delivery_at is not null)
    and not private.is_admin() then
    raise exception 'Solo administración puede cancelar productos entregados' using errcode='42501';
  end if;

  select coalesce(jsonb_object_agg(id,name),'{}'::jsonb) into names
    from public.products where o.items ? id;
  select coalesce(jsonb_agg(to_jsonb(d) order by d.product_id,d.ingredient_id),'[]'::jsonb) into detail
    from (
      select a.product_id,a.ingredient_id,i.name,i.unit,
        sum(case when a.unit_number<=coalesce((o.delivered_items->>a.product_id)::int,0)
          then a.quantity else 0 end) as consumed,
        sum(case when a.unit_number>coalesce((o.delivered_items->>a.product_id)::int,0)
          then a.quantity else 0 end) as restored
      from private.order_allocations a join public.ingredients i on i.id=a.ingredient_id
      where a.table_id=p_table_id group by a.product_id,a.ingredient_id,i.name,i.unit
    ) d;
  insert into public.order_cancellations(table_id,version,cancelled_by_id,cancelled_by,reason,
    opened_at,ordered_at,ordered_by,last_delivery_at,guests,total,items,delivered_items,unit_prices,product_names,inventory)
    values(o.table_id,o.version,auth.uid(),person,trim(p_reason),o.opened_at,o.ordered_at,o.ordered_by,
      coalesce(o.delivered_at,o.previous_delivery_at),o.guests,o.total,o.items,o.delivered_items,o.unit_prices,names,detail);

  -- Return only pending units at their original recipe. Remove allocations for
  -- delivered units without a stock movement, exactly like a completed visit.
  perform private.apply_order_stock(o.table_id,o.items,o.delivered_items,'cancel');
  perform private.apply_order_stock(o.table_id,o.delivered_items,'{}','close');
  update public.table_orders set version=o.version+1,guests=0,items='{}',delivered_items='{}',
    total=0,unit_prices=null,opened_at=null,ordered_at=null,ordered_by=null,delivered_at=null,
    previous_delivery_at=null,previous_ordered_at=null
    where table_id=p_table_id returning * into o;
  return o;
end $$;

-- The legacy route must never silently cancel an order without an audit event.
create or replace function public.update_order(p_table_id int,p_version bigint,p_action text,
  p_guests int default null,p_items jsonb default null,p_expected_total bigint default null)
returns public.table_orders language plpgsql security definer set search_path=''
as $$
begin
  if p_action='cancel' then
    raise exception 'Actualiza la aplicación e indica el motivo de cancelación';
  end if;
  if p_action is null or p_action not in ('save','deliver') then
    raise exception 'Selecciona el medio de pago para cobrar la mesa';
  end if;
  perform pg_advisory_xact_lock_shared(887041,2);
  perform private.cash_operator();
  return private.update_order(p_table_id,p_version,p_action,p_guests,p_items,p_expected_total);
end $$;
revoke all on function public.cancel_order(int,bigint,text),public.update_order(int,bigint,text,int,jsonb,bigint)
  from public,anon,authenticated;
grant execute on function public.cancel_order(int,bigint,text),public.update_order(int,bigint,text,int,jsonb,bigint)
  to authenticated;

create or replace function public.close_cash(p_session_id uuid,p_counted_cash bigint,p_payment_count int,p_note text default null)
returns public.cash_sessions language plpgsql security definer set search_path=''
as $$
declare
  person text;
  result public.cash_sessions;
begin
  perform pg_advisory_xact_lock(887041,2);
  person:=private.cash_operator();
  if p_counted_cash is null or p_counted_cash not between 0 and 999999999999 or length(p_note)>500 then
    raise exception 'Verifica el efectivo contado y la nota de cierre';
  end if;
  select * into result from public.cash_sessions where id=p_session_id and closed_at is null for update;
  if not found then raise exception 'La caja ya no está abierta'; end if;
  if p_payment_count is distinct from result.payment_count then
    raise exception 'Los cobros cambiaron. Actualiza y vuelve a contar el efectivo.';
  end if;
  -- A session owns only its payments. Open orders survive across sessions.
  update public.cash_sessions set closed_at=clock_timestamp(),closed_by=person,closed_by_id=auth.uid(),
    counted_cash=p_counted_cash,difference=p_counted_cash-expected_cash,note=nullif(trim(p_note),'')
    where id=p_session_id returning * into result;
  return result;
end $$;

revoke all on function public.close_cash(uuid,bigint,int,text) from public,anon,authenticated;
grant execute on function public.close_cash(uuid,bigint,int,text) to authenticated;
