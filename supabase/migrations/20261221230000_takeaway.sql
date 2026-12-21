-- Independent takeaway sales; no placeholder tables, seats or visits.
create table public.takeaway_orders (
  id uuid primary key,
  reference bigint generated always as identity unique,
  version bigint not null default 1 check(version>0),
  status text not null default 'pending' check(status in ('pending','delivered','paid','cancelled')),
  note text check(length(note)<=300),
  ordered_at timestamptz not null default clock_timestamp(),
  ordered_by text not null,
  ordered_by_id uuid not null,
  items jsonb not null,
  strengths jsonb not null,
  unit_prices jsonb not null,
  product_names jsonb not null,
  total bigint not null check(total>0),
  delivered_at timestamptz,
  delivered_by text,
  delivered_by_id uuid,
  paid_at timestamptz,
  paid_by text,
  paid_by_id uuid,
  payment_method text check(payment_method in ('cash','transfer')),
  cancelled_at timestamptz,
  cancelled_by text,
  cancelled_by_id uuid,
  cancel_reason text check(length(cancel_reason) between 1 and 500),
  unique(id,reference),
  check((status='paid')=(paid_at is not null) and (status='paid')=(payment_method is not null)),
  check((status='cancelled')=(cancelled_at is not null) and (status='cancelled')=(cancel_reason is not null)),
  check(status='cancelled' or (status='pending')=(delivered_at is null))
);
create index takeaway_history on public.takeaway_orders(ordered_at desc);
create index takeaway_active on public.takeaway_orders(ordered_at)
  where status in ('pending','delivered');
create index takeaway_sales on public.takeaway_orders(paid_at) where status='paid';

alter table public.takeaway_orders enable row level security;
revoke all on public.takeaway_orders from public,anon,authenticated;
revoke all on sequence public.takeaway_orders_reference_seq from public,anon,authenticated;
grant select on public.takeaway_orders to authenticated;
create policy takeaway_read on public.takeaway_orders for select to authenticated using (
  (select private.is_admin()) or (
    (status in ('pending','delivered') or coalesce(paid_at,cancelled_at)>=now()-interval '24 hours')
    and exists(select from public.shifts where user_id=(select auth.uid()) and ended_at is null
      and last_activity_at>now()-interval '60 minutes')
  )
);

-- The source of each payment is exclusive. Existing visit receipts stay unchanged.
alter table public.cash_payments
  alter column visit_id drop not null,
  alter column table_id drop not null,
  add column takeaway_id uuid unique,
  add column takeaway_reference bigint,
  add foreign key(takeaway_id,takeaway_reference) references public.takeaway_orders(id,reference),
  add constraint one_payment_source check(
    (visit_id is not null and table_id is not null and takeaway_id is null and takeaway_reference is null)
    or (visit_id is null and table_id is null and takeaway_id is not null and takeaway_reference is not null)
  );

-- Only pending items can be edited. Keep the exact recipe assigned to each
-- unit, so a later change to the product never changes the refund.
create table private.takeaway_allocations (
  order_id uuid not null references public.takeaway_orders(id),
  product_id text not null,
  unit_number int not null,
  ingredient_id uuid not null,
  quantity numeric(12,3) not null,
  primary key(order_id,product_id,unit_number,ingredient_id)
);
alter table private.takeaway_allocations enable row level security;
revoke all on private.takeaway_allocations from public,anon,authenticated;

create function private.takeaway_stock(p_id uuid,p_reference bigint,before_items jsonb,after_items jsonb)
returns void language plpgsql set search_path=''
as $$
declare movement record;
begin
  if before_items=after_items then return; end if;
  for movement in
    with removed as (
      delete from private.takeaway_allocations a where a.order_id=p_id
        and a.unit_number>coalesce((after_items->>a.product_id)::int,0)
      returning ingredient_id,quantity
    ), added as (
      insert into private.takeaway_allocations(order_id,product_id,unit_number,ingredient_id,quantity)
      select p_id,r.product_id,n,r.ingredient_id,r.quantity from jsonb_each_text(after_items) i
        join public.recipes r on r.product_id=i.key
        cross join lateral generate_series(coalesce((before_items->>i.key)::int,0)+1,i.value::int) n
      returning ingredient_id,quantity
    )
    select ingredient_id,sum(delta) as amount from (
      select ingredient_id,quantity as delta from removed
      union all select ingredient_id,-quantity from added
    ) changes group by ingredient_id having sum(delta)<>0 order by ingredient_id
  loop
    perform private.move_stock(movement.ingredient_id,movement.amount,
      concat(case when after_items='{}' then 'Cancelación' when movement.amount>0 then 'Devolución'
        else 'Consumo' end,' para llevar #',p_reference),null);
  end loop;
end $$;

create function public.save_takeaway(p_id uuid,p_version bigint,p_items jsonb,p_strengths jsonb,
  p_expected_total bigint,p_note text default null)
returns public.takeaway_orders language plpgsql security definer set search_path=''
as $$
declare
  person text;
  prior public.takeaway_orders;
  result public.takeaway_orders;
  prices jsonb;
  names jsonb;
  amount bigint;
  line record;
begin
  perform pg_advisory_xact_lock_shared(887041,2);
  person:=private.cash_operator();
  p_note:=nullif(trim(p_note),'');
  if p_id is null or p_version is null or p_version<0 or length(p_note)>300
    or jsonb_typeof(p_items) is distinct from 'object' or p_items='{}'
    or jsonb_typeof(p_strengths) is distinct from 'object' then
    raise exception 'Verifica los productos, los términos y la nota del pedido';
  end if;
  if exists(select from jsonb_each(p_items) i where jsonb_typeof(i.value)<>'number'
    or i.value::text !~ '^[1-9][0-9]?$') then raise exception 'Cantidad no válida'; end if;

  -- Serialize creation as well as edits. The client reuses its UUID when
  -- retrying a lost response, so retries cannot create a second order.
  if p_version=0 then perform pg_advisory_xact_lock(887042,hashtext(p_id::text)); end if;
  select * into prior from public.takeaway_orders where id=p_id for update;
  if p_version=0 and prior.version=1 and prior.ordered_by_id=auth.uid()
    and prior.items=p_items and prior.strengths=p_strengths and prior.total=p_expected_total
    and prior.note is not distinct from p_note then return prior; end if;
  if p_version<>coalesce(prior.version,0) or prior.status<>'pending' then
    raise exception 'El pedido cambió. Actualiza para continuar.' using errcode='40001';
  end if;

  perform 1 from public.products where p_items ? id order by id for share;
  select jsonb_object_agg(i.key,coalesce((prior.unit_prices->>i.key)::int,p.price)),
    jsonb_object_agg(i.key,coalesce(prior.product_names->>i.key,p.name)),
    sum(i.value::int::bigint*coalesce((prior.unit_prices->>i.key)::int,p.price))
    into prices,names,amount
    from jsonb_each_text(p_items) i left join public.products p on p.id=i.key;
  if exists(select from jsonb_each(prices) where value='null'::jsonb)
    or exists(select from jsonb_each(names) where value='null'::jsonb) then
    raise exception 'Producto no disponible o sin precio';
  end if;
  if amount is distinct from p_expected_total then
    raise exception 'Los precios cambiaron. Actualiza la carta y revisa el pedido.';
  end if;
  for line in select * from jsonb_each(p_strengths) loop
    if not (p_items ? line.key) or jsonb_typeof(line.value)<>'object' or line.value='{}' then
      raise exception 'Verifica el producto y su término';
    end if;
    if exists(select from jsonb_each(line.value) v
      where v.key not in ('light','medium','dark') or jsonb_typeof(v.value)<>'number'
        or v.value::text !~ '^[1-9][0-9]?$') then raise exception 'Término o cantidad inválida'; end if;
    if (select sum(value::int) from jsonb_each_text(line.value))>(p_items->>line.key)::int then
      raise exception 'Hay más términos que bebidas';
    end if;
    if not exists(select from public.products where id=line.key and allow_strength)
      and exists(select from jsonb_each_text(line.value) v
        where v.value::int>coalesce((prior.strengths->line.key->>v.key)::int,0)) then
      raise exception 'Este producto no admite términos. Actualiza la carta.';
    end if;
  end loop;

  if p_version=0 then
    insert into public.takeaway_orders(id,note,ordered_by,ordered_by_id,items,strengths,unit_prices,product_names,total)
      values(p_id,p_note,person,auth.uid(),p_items,p_strengths,prices,names,amount) returning * into result;
  else
    update public.takeaway_orders set version=version+1,note=p_note,items=p_items,
      strengths=p_strengths,unit_prices=prices,product_names=names,total=amount
      where id=p_id returning * into result;
  end if;
  perform private.takeaway_stock(p_id,result.reference,coalesce(prior.items,'{}'),p_items);
  return result;
end $$;

-- All terminal transitions take the same locks as table checkout, always in
-- venue / shift / cash session (when paying) / order sequence.
create function private.finish_takeaway(p_id uuid,p_version bigint,p_action text,p_reason text,
  p_session_id uuid,p_method text,p_expected_total bigint)
returns public.takeaway_orders language plpgsql set search_path=''
as $$
declare
  person text;
  o public.takeaway_orders;
  at_time timestamptz;
  cash_delta bigint;
begin
  perform pg_advisory_xact_lock_shared(887041,2);
  person:=private.cash_operator();
  if p_action='pay' then
    if p_method is null or p_method not in ('cash','transfer') then
      raise exception 'Elige efectivo o transferencia';
    end if;
    perform 1 from public.cash_sessions where id=p_session_id and closed_at is null for update;
    if not found then raise exception 'La caja cambió o está cerrada'; end if;
  end if;
  select * into o from public.takeaway_orders where id=p_id for update;
  if not found or o.version is distinct from p_version or o.status not in ('pending','delivered') then
    raise exception 'El pedido cambió. Actualiza para continuar.' using errcode='40001';
  end if;
  at_time:=clock_timestamp();
  if p_action='cancel' then
    p_reason:=trim(p_reason);
    if p_reason is null or length(p_reason) not between 1 and 500 then
      raise exception 'Indica el motivo de cancelación';
    end if;
    if o.status='delivered' and not private.is_admin() then
      raise exception 'Solo administración puede cancelar un pedido entregado' using errcode='42501';
    end if;
    if o.status='pending' then
      perform private.takeaway_stock(o.id,o.reference,o.items,'{}');
    end if;
    update public.takeaway_orders set version=version+1,status='cancelled',cancel_reason=p_reason,
      cancelled_at=at_time,cancelled_by=person,cancelled_by_id=auth.uid()
      where id=p_id returning * into o;
  elsif p_action in ('deliver','pay') then
    if p_action='deliver' and o.status<>'pending' then raise exception 'Pedido ya entregado'; end if;
    if p_action='pay' and p_expected_total is distinct from o.total then
      raise exception 'El total cambió. Revisa el pedido antes de cobrar';
    end if;
    if o.status='pending' then
      -- Delivered stock is consumed, including if an admin later cancels.
      delete from private.takeaway_allocations where order_id=p_id;
      o.delivered_at:=at_time;
      o.delivered_by:=person;
      o.delivered_by_id:=auth.uid();
    end if;
    if p_action='pay' then
      o.paid_at:=at_time;
      o.paid_by:=person;
      o.paid_by_id:=auth.uid();
      o.payment_method:=p_method;
      insert into public.cash_payments(takeaway_id,takeaway_reference,cash_session_id,payment_method,
        total,paid_by,paid_by_id,closed_at)
        values(o.id,o.reference,p_session_id,p_method,o.total,person,auth.uid(),at_time);
      cash_delta:=case when p_method='cash' then o.total else 0 end;
      update public.cash_sessions set payment_count=payment_count+1,cash_total=cash_total+cash_delta,
        expected_cash=expected_cash+cash_delta,transfer_total=transfer_total+o.total-cash_delta
        where id=p_session_id;
    end if;
    update public.takeaway_orders set version=version+1,
      status=case when p_action='pay' then 'paid' else 'delivered' end,
      delivered_at=o.delivered_at,delivered_by=o.delivered_by,delivered_by_id=o.delivered_by_id,
      paid_at=o.paid_at,paid_by=o.paid_by,paid_by_id=o.paid_by_id,payment_method=o.payment_method
      where id=p_id returning * into o;
  else
    raise exception 'Acción no válida';
  end if;
  return o;
end $$;

create function public.deliver_takeaway(p_id uuid,p_version bigint)
returns public.takeaway_orders language sql security definer set search_path=''
as $$ select private.finish_takeaway(p_id,p_version,'deliver',null,null,null,null) $$;
create function public.cancel_takeaway(p_id uuid,p_version bigint,p_reason text)
returns public.takeaway_orders language sql security definer set search_path=''
as $$ select private.finish_takeaway(p_id,p_version,'cancel',p_reason,null,null,null) $$;
create function public.pay_takeaway(p_id uuid,p_version bigint,p_session_id uuid,p_method text,p_expected_total bigint)
returns public.takeaway_orders language sql security definer set search_path=''
as $$ select private.finish_takeaway(p_id,p_version,'pay',null,p_session_id,p_method,p_expected_total) $$;

revoke all on function private.finish_takeaway(uuid,bigint,text,text,uuid,text,bigint),
  private.takeaway_stock(uuid,bigint,jsonb,jsonb),
  public.save_takeaway(uuid,bigint,jsonb,jsonb,bigint,text),public.deliver_takeaway(uuid,bigint),
  public.cancel_takeaway(uuid,bigint,text),public.pay_takeaway(uuid,bigint,uuid,text,bigint)
  from public,anon,authenticated;
grant execute on function public.save_takeaway(uuid,bigint,jsonb,jsonb,bigint,text),
  public.deliver_takeaway(uuid,bigint),public.cancel_takeaway(uuid,bigint,text),
  public.pay_takeaway(uuid,bigint,uuid,text,bigint) to authenticated;
alter publication supabase_realtime add table public.takeaway_orders;

-- Keep table analytics based on visits alone. Only product statistics span
-- both channels, with sales attributed to the payment date, not order date.
create or replace function public.product_stats(p_period text default 'all')
returns table (id text, name text, category text, price int, unit_cost int,
  active_units bigint, closed_units bigint, revenue bigint)
language plpgsql stable security definer set search_path=''
as $$
declare since timestamptz;
begin
  if not private.is_admin() then raise exception 'Solo administración' using errcode='42501'; end if;
  if p_period='all' then since:='-infinity';
  elsif p_period in ('day','week','month') then since:=date_trunc(p_period,now(),'America/Bogota');
  else raise exception 'Periodo no válido'; end if;
  return query
    with receipts as (
      select o.items, false as closed, null::jsonb as prices from public.table_orders o
        where o.opened_at>=since
      union all
      select v.items, true, v.unit_prices from public.visits v where v.closed_at>=since
      union all
      select a.items,a.status='paid',a.unit_prices from public.takeaway_orders a
        where (a.status='paid' and a.paid_at>=since)
          or (a.status in ('pending','delivered') and a.ordered_at>=since)
    ), quantities as (
      select i.key, i.value::int as qty, r.closed, (r.prices->>i.key)::int as sold_price
        from receipts r cross join lateral jsonb_each_text(r.items) i
    ), totals as (
      select q.key, sum(q.qty) filter (where not q.closed) as active_count,
        sum(q.qty) filter (where q.closed) as closed_count,
        bool_or(q.closed and q.sold_price is null) as missing,
        sum(q.qty::bigint*q.sold_price) filter (where q.closed) as billed
      from quantities q group by q.key
    )
    select p.id,p.name,p.category,p.price,c.unit_cost,coalesce(t.active_count,0),coalesce(t.closed_count,0),
      case when t.missing then null::bigint else coalesce(t.billed,0)::bigint end
    from public.products p left join public.product_costs c on c.product_id=p.id
      left join totals t on t.key=p.id order by p.display_order;
end $$;
