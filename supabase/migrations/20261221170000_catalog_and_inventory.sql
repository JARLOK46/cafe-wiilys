-- Admin catalog and inventory. Private allocations retain the exact recipe used by
-- each unit; removing a pending unit returns its original ingredients (last in first out).
create table public.ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(name) between 1 and 120),
  unit text not null check(length(unit) between 1 and 24),
  minimum numeric(12,3) not null default 0 check(minimum>=0),
  stock numeric(18,3) not null default 0 check(stock>=0)
);
create unique index ingredient_names on public.ingredients(lower(name));
create table public.recipes (
  product_id text not null references public.products(id),
  ingredient_id uuid not null references public.ingredients(id),
  quantity numeric(12,3) not null check(quantity>0),
  primary key(product_id,ingredient_id)
);
create index recipes_by_ingredient on public.recipes(ingredient_id);
create table public.stock_movements (
  id bigint generated always as identity primary key,
  ingredient_id uuid not null references public.ingredients(id),
  delta numeric(18,3) not null check(delta<>0),
  balance numeric(18,3) not null check(balance>=0),
  note text not null,
  created_at timestamptz not null default clock_timestamp(),
  table_id smallint references public.dining_tables(id),
  actor_id uuid default auth.uid()
);
create index movements_by_ingredient on public.stock_movements(ingredient_id,id desc);
create table private.order_allocations (
  table_id smallint not null,
  product_id text not null,
  unit_number int not null,
  ingredient_id uuid not null,
  quantity numeric(12,3) not null,
  primary key(table_id,product_id,unit_number,ingredient_id)
);
alter table private.order_allocations enable row level security;
alter table public.ingredients enable row level security;
alter table public.recipes enable row level security;
alter table public.stock_movements enable row level security;
revoke all on private.order_allocations,public.ingredients,public.recipes,public.stock_movements
  from public,anon,authenticated;
grant select on public.ingredients,public.recipes,public.stock_movements to authenticated;
create policy admin_ingredients on public.ingredients for select to authenticated using ((select private.is_admin()));
create policy admin_recipes on public.recipes for select to authenticated using ((select private.is_admin()));
create policy admin_movements on public.stock_movements for select to authenticated using ((select private.is_admin()));

create function private.move_stock(ingredient uuid, change numeric, reason text, at_table int)
returns public.ingredients language plpgsql set search_path=''
as $$
declare result public.ingredients;
begin
  select * into result from public.ingredients where id=ingredient for update;
  if not found then raise exception 'Ingrediente no encontrado'; end if;
  if result.stock+change<0 then
    raise exception 'Stock insuficiente de %: disponible % %, se necesitan % %.',
      result.name, trim_scale(result.stock), result.unit, trim_scale(-change), result.unit;
  end if;
  update public.ingredients set stock=stock+change where id=ingredient returning * into result;
  insert into public.stock_movements(ingredient_id,delta,balance,note,table_id)
    values(ingredient,change,result.stock,reason,at_table);
  return result;
end $$;

create function public.adjust_stock(p_ingredient_id uuid,p_delta numeric,p_note text)
returns public.ingredients language plpgsql security definer set search_path=''
as $$
begin
  if not private.is_admin() then raise exception 'Solo administración' using errcode='42501'; end if;
  if p_delta is null or p_delta=0 or abs(p_delta)>=1000000000 or p_delta<>round(p_delta,3)
    or coalesce(length(trim(p_note)),0) not between 1 and 240 then
    raise exception 'Indica una cantidad válida y el motivo del movimiento';
  end if;
  return private.move_stock(p_ingredient_id,p_delta,trim(p_note),null);
end $$;

create function public.save_ingredient(p_id uuid,p_name text,p_unit text,p_minimum numeric,p_initial numeric default 0)
returns public.ingredients language plpgsql security definer set search_path=''
as $$
declare result public.ingredients;
begin
  if not private.is_admin() then raise exception 'Solo administración' using errcode='42501'; end if;
  if coalesce(length(trim(p_name)),0) not between 1 and 120 or coalesce(length(trim(p_unit)),0) not between 1 and 24
    or p_minimum is null or p_minimum<0 or p_minimum>=1000000000 or round(p_minimum,3)<>p_minimum
    or p_initial is null or p_initial<0 or p_initial>=1000000000 or round(p_initial,3)<>p_initial then
    raise exception 'Datos de ingrediente inválidos';
  end if;
  if p_id is null then
    insert into public.ingredients(name,unit,minimum) values(trim(p_name),trim(p_unit),p_minimum)
      returning * into result;
    if p_initial>0 then result:=private.move_stock(result.id,p_initial,'Inventario inicial',null); end if;
  else
    if p_initial<>0 then raise exception 'El saldo inicial solo se indica al crear'; end if;
    update public.ingredients set name=trim(p_name),minimum=p_minimum
      where id=p_id and unit=trim(p_unit) returning * into result;
    if not found then raise exception 'Ingrediente inexistente o cambio de unidad no permitido'; end if;
  end if;
  return result;
exception when unique_violation then raise exception 'Ya existe un ingrediente con ese nombre';
end $$;

create function public.save_product(p_id text,p_name text,p_category text,p_description text,p_price int,p_recipe jsonb default null)
returns public.products language plpgsql security definer set search_path=''
as $$
declare result public.products;
begin
  if not private.is_admin() then raise exception 'Solo administración' using errcode='42501'; end if;
  if coalesce(length(trim(p_name)),0) not between 1 and 120 or coalesce(length(trim(p_category)),0) not between 1 and 80
    or length(p_description)>1000 or p_price not between 1 and 999999999 then
    raise exception 'Datos del producto inválidos';
  end if;
  if p_id is null then
    perform pg_advisory_xact_lock(887041,1);
    insert into public.products(id,name,category,description,price,display_order)
    select 'p-'||gen_random_uuid(),trim(p_name),trim(p_category),coalesce(trim(p_description),''),p_price,
      coalesce(max(display_order),0)+1 from public.products returning * into result;
  else
    update public.products set name=trim(p_name),category=trim(p_category),
      description=coalesce(trim(p_description),''),price=p_price where id=p_id returning * into result;
    if not found then raise exception 'Producto no encontrado'; end if;
  end if;
  if p_recipe is not null then
    if jsonb_typeof(p_recipe)<>'object' then raise exception 'Receta no válida'; end if;
    if exists(select from jsonb_each(p_recipe) r left join public.ingredients i on i.id::text=r.key
      where i.id is null or jsonb_typeof(r.value)<>'number' or (r.value::text)::numeric<=0
        or (r.value::text)::numeric>=1000000000 or round((r.value::text)::numeric,3)<>(r.value::text)::numeric)
    then raise exception 'Verifica los ingredientes y cantidades de la receta'; end if;
    delete from public.recipes where product_id=result.id;
    insert into public.recipes(product_id,ingredient_id,quantity)
      select result.id,key::uuid,value::numeric from jsonb_each_text(p_recipe);
  end if;
  return result;
end $$;

create function private.apply_order_stock(t int, before_items jsonb, after_items jsonb, action text)
returns void language plpgsql set search_path=''
as $$
declare movement record;
begin
  if action='close' then
    delete from private.order_allocations where table_id=t;
    return;
  end if;
  if before_items=after_items then return; end if;
  -- Existing orders have no allocations, so no historical consumption is fabricated.
  for movement in
    with removed as (
      delete from private.order_allocations a where a.table_id=t
        and a.unit_number>coalesce((after_items->>a.product_id)::int,0)
      returning ingredient_id,quantity
    ), added as (
      insert into private.order_allocations(table_id,product_id,unit_number,ingredient_id,quantity)
      select t,r.product_id,n,r.ingredient_id,r.quantity from jsonb_each_text(after_items) i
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
      case when action='cancel' then 'Cancelación de pedido'
        when movement.amount>0 then 'Devolución de pedido' else 'Consumo de pedido' end,t);
  end loop;
end $$;

-- The receipt trigger still copies the locked prices on checkout.
drop trigger snapshot_menu on public.table_orders;
drop function public.update_order(int,bigint,text,int,jsonb);
create or replace function public.update_order(p_table_id int, p_version bigint, p_action text,
  p_guests int default null, p_items jsonb default null, p_expected_total bigint default null)
returns public.table_orders language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  person text;
  admin boolean;
  o public.table_orders;
  at_time timestamptz;
  valid boolean;
begin
  select full_name, role='admin' into person, admin from public.profiles where id=actor;
  if not found then raise exception 'Sin perfil' using errcode='42501'; end if;
  select * into o from public.table_orders where table_id=p_table_id for update;
  if not found then raise exception 'Mesa inexistente'; end if;
  if not admin then
    perform 1 from public.shifts where user_id=actor and ended_at is null
      and last_activity_at > clock_timestamp()-interval '60 minutes' for update;
    if not found then raise exception 'Se requiere turno activo' using errcode='42501'; end if;
  end if;
  if p_version is distinct from o.version then
    raise exception 'La mesa cambió. Actualiza el pedido.' using errcode='40001';
  end if;
  at_time := clock_timestamp();

  case p_action
    when 'save' then
      if p_guests is null or p_guests not between 1 and 99
        or jsonb_typeof(p_items) is distinct from 'object' then
        raise exception 'Comensales o pedido no válidos';
      end if;
      if p_items='{}'::jsonb then raise exception 'Agrega al menos un producto'; end if;
      -- Only integer quantities and products with published prices are billable.
      if exists (select from jsonb_each(p_items) i
        where jsonb_typeof(i.value)<>'number' or i.value::text !~ '^[1-9][0-9]?$') then
        raise exception 'Cantidad no válida';
      end if;
      if exists (select from jsonb_each_text(o.delivered_items) d
        where coalesce((p_items->>d.key)::int,0)<d.value::int) then
        raise exception 'No se pueden quitar productos entregados';
      end if;
      -- Serialize recipe changes with orders and lock in deterministic product order.
      perform 1 from public.products where p_items ? id order by id for share;
      select bool_and(q.price is not null),sum(q.price::bigint*q.qty),jsonb_object_agg(q.key,q.price)
        into valid,o.total,o.unit_prices from (
          select i.key,i.value::int as qty,coalesce((o.unit_prices->>i.key)::int,p.price) as price
          from jsonb_each_text(p_items) i left join public.products p on p.id=i.key
        ) q;
      if p_expected_total is not null and p_expected_total<>o.total then
        raise exception 'Los precios cambiaron. Actualiza la carta y revisa el pedido.';
      end if;
      if not valid then raise exception 'Producto no disponible o sin precio'; end if;

      o.opened_at := coalesce(o.opened_at,at_time);
      o.guests := p_guests;
      if p_items=o.delivered_items then
        -- Removing only the pending round restores the previous receipt.
        o.ordered_at := o.previous_ordered_at;
        o.delivered_at := o.previous_delivery_at;
      elsif o.items='{}'::jsonb or o.delivered_at is not null then
        o.ordered_by := coalesce(o.ordered_by,person);
        o.ordered_at := at_time;
        o.delivered_at := null;
      end if;
      o.items := p_items;
    when 'deliver' then
      if o.items='{}'::jsonb or o.delivered_at is not null then
        raise exception 'No hay pedido pendiente';
      end if;
      o.delivered_items := o.items;
      o.delivered_at := at_time;
      o.previous_delivery_at := at_time;
      o.previous_ordered_at := o.ordered_at;
    when 'close', 'cancel' then
      if o.opened_at is null then raise exception 'Mesa libre'; end if;
      if p_action='cancel' then
        if o.delivered_items<>'{}'::jsonb or o.delivered_at is not null then
          raise exception 'No se puede cancelar una cuenta con productos entregados';
        end if;
      else
        if o.items='{}'::jsonb or o.items<>o.delivered_items then
          raise exception 'No hay pedido entregado o quedan productos pendientes';
        end if;
        insert into public.visits(table_id,version,guests,items,delivered_items,total,
          opened_at,ordered_at,ordered_by,delivered_at,closed_at)
          values(o.table_id,o.version+1,o.guests,o.items,o.delivered_items,o.total,
            o.opened_at,o.ordered_at,o.ordered_by,o.delivered_at,at_time);
      end if;
      o.guests := 0;
      o.items := '{}';
      o.delivered_items := '{}';
      o.total := 0;
      o.unit_prices := null;
      o.opened_at := null;
      o.ordered_at := null;
      o.ordered_by := null;
      o.delivered_at := null;
      o.previous_delivery_at := null;
      o.previous_ordered_at := null;
    else raise exception 'Acción no válida';
  end case;
  perform private.apply_order_stock(p_table_id,
    (select items from public.table_orders where table_id=p_table_id),o.items,p_action);
  update public.table_orders set unit_prices=o.unit_prices,
    version=o.version+1, guests=o.guests, items=o.items, delivered_items=o.delivered_items,
    total=o.total, opened_at=o.opened_at, ordered_at=o.ordered_at,
    ordered_by=o.ordered_by, delivered_at=o.delivered_at,
    previous_delivery_at=o.previous_delivery_at, previous_ordered_at=o.previous_ordered_at
    where table_id=p_table_id returning * into o;
  return o;
end $$;

revoke all on function private.move_stock(uuid,numeric,text,int),private.apply_order_stock(int,jsonb,jsonb,text)
  from public,anon,authenticated;
revoke all on function public.save_product(text,text,text,text,int,jsonb),
  public.save_ingredient(uuid,text,text,numeric,numeric),public.adjust_stock(uuid,numeric,text),
  public.update_order(int,bigint,text,int,jsonb,bigint) from public,anon,authenticated;
grant execute on function public.save_product(text,text,text,text,int,jsonb),
  public.save_ingredient(uuid,text,text,numeric,numeric),public.adjust_stock(uuid,numeric,text),
  public.update_order(int,bigint,text,int,jsonb,bigint) to authenticated;
alter publication supabase_realtime add table public.products,public.ingredients,public.recipes,public.stock_movements;
