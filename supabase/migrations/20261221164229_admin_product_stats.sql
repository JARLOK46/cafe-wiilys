-- Keep purchase costs outside the public catalog.
create table public.product_costs (
  product_id text primary key references public.products(id),
  unit_cost integer not null check (unit_cost between 0 and 999999999)
);
alter table public.product_costs enable row level security;
revoke all on public.product_costs from public, anon, authenticated;
grant select on public.product_costs to authenticated;
create policy admin_costs on public.product_costs for select to authenticated
  using ((select private.is_admin()));

create function public.set_product_cost(p_product_id text, p_cost integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_admin() then raise exception 'Solo administración' using errcode='42501'; end if;
  if p_cost is null then
    delete from public.product_costs where product_id=p_product_id;
  else
    insert into public.product_costs(product_id,unit_cost) values(p_product_id,p_cost)
      on conflict(product_id) do update set unit_cost=excluded.unit_cost;
  end if;
end $$;

-- Snapshot the same menu used for the saved total, never retroactively reprice visits.
alter table public.table_orders add column unit_prices jsonb;
alter table public.visits add column unit_prices jsonb;
create function private.capture_menu_prices() returns trigger language plpgsql set search_path=''
as $$
declare check_total bigint;
begin
  if tg_table_name='table_orders' then
    select jsonb_object_agg(p.id,p.price), sum(p.price::bigint*i.value::int)
      into new.unit_prices,check_total
      from jsonb_each_text(new.items) i join public.products p on i.key=p.id;
    if coalesce(check_total,0)<>new.total then new.unit_prices:=null; end if;
  else
    select unit_prices into new.unit_prices from public.table_orders
      where table_id=new.table_id and items=new.items and total=new.total and version+1=new.version;
  end if;
  return new;
end $$;
revoke all on function private.capture_menu_prices() from public,anon,authenticated;
create trigger snapshot_menu before update on public.table_orders for each row
  when (new.items is distinct from old.items or new.total is distinct from old.total)
  execute function private.capture_menu_prices();
create trigger snapshot_receipt before insert on public.visits for each row
  execute function private.capture_menu_prices();

create function public.product_stats(p_period text default 'all')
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
revoke all on function public.product_stats(text),public.set_product_cost(text,integer) from public,anon,authenticated;
grant execute on function public.product_stats(text),public.set_product_cost(text,integer) to authenticated;
