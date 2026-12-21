create or replace function public.update_order(p_table_id int, p_version bigint, p_action text,
  p_guests int default null, p_items jsonb default null)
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
      select coalesce(bool_and(p.price is not null),true), coalesce(sum(p.price::bigint*i.value::int),0)
        into valid, o.total
        from jsonb_each_text(p_items) i left join public.products p on p.id=i.key;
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
      o.opened_at := null;
      o.ordered_at := null;
      o.ordered_by := null;
      o.delivered_at := null;
      o.previous_delivery_at := null;
      o.previous_ordered_at := null;
    else raise exception 'Acción no válida';
  end case;
  update public.table_orders set
    version=o.version+1, guests=o.guests, items=o.items, delivered_items=o.delivered_items,
    total=o.total, opened_at=o.opened_at, ordered_at=o.ordered_at,
    ordered_by=o.ordered_by, delivered_at=o.delivered_at,
    previous_delivery_at=o.previous_delivery_at, previous_ordered_at=o.previous_ordered_at
    where table_id=p_table_id returning * into o;
  return o;
end $$;
revoke all on function public.update_order(int,bigint,text,int,jsonb) from public,anon,authenticated;
grant execute on function public.update_order(int,bigint,text,int,jsonb) to authenticated;
