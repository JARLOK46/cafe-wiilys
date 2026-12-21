-- The product ID, not its optional preparation, determines billing and stock.
alter table public.products add column allow_strength boolean not null default false;
-- One-time opt-in. Later category changes must not override admin choices.
update public.products set allow_strength=true where category='Café caliente';
alter table public.table_orders
  add column strengths jsonb not null default '{}',
  add column delivered_strengths jsonb not null default '{}';
alter table public.visits
  add column strengths jsonb not null default '{}',
  add column delivered_strengths jsonb not null default '{}';
alter table public.order_cancellations
  add column strengths jsonb not null default '{}',
  add column delivered_strengths jsonb not null default '{}';

create function public.save_strength_product(p_id text,p_name text,p_category text,
  p_description text,p_price int,p_allow_strength boolean,p_recipe jsonb default null)
returns public.products language plpgsql security definer set search_path=''
as $$
declare result public.products;
begin
  -- save_product checks admin privileges and locks the product until commit.
  result:=public.save_product(p_id,p_name,p_category,p_description,p_price,p_recipe);
  if result.allow_strength is distinct from p_allow_strength then
    update public.products set allow_strength=p_allow_strength
      where id=result.id returning * into strict result;
  end if;
  return result;
end $$;

-- A transaction-local handoff, consumed in the same statement by the trigger.
-- No connection settings or client-writable staging data.
create table private.order_strength_inputs (
  transaction_id xid8 primary key,
  table_id int not null,
  strengths jsonb not null
);
alter table private.order_strength_inputs enable row level security;
revoke all on private.order_strength_inputs from public,anon,authenticated;

-- Both original routes still enforce their own user, shift, version, seat,
-- total and stock checks. The trigger below validates the untrusted breakdown
-- in the same row update, after product locks and before Realtime sees it.
create function public.save_strength_order(p_table_id int,p_version bigint,p_guests int,
  p_items jsonb,p_expected_total bigint,p_strengths jsonb,p_seat_versions jsonb default null)
returns public.table_orders language plpgsql security definer set search_path=''
as $$
declare result public.table_orders;
begin
  if jsonb_typeof(p_strengths) is distinct from 'object' or p_expected_total is null then
    raise exception 'Verifica el total y los términos del pedido';
  end if;
  insert into private.order_strength_inputs values(pg_current_xact_id(),p_table_id,p_strengths);
  if p_seat_versions is not null then
    result:=public.update_bar_order(p_table_id,p_version,p_guests,p_items,p_expected_total,p_seat_versions);
  else
    result:=public.update_order(p_table_id,p_version,'save',p_guests,p_items,p_expected_total);
  end if;
  if exists(select from private.order_strength_inputs where transaction_id=pg_current_xact_id()) then
    raise exception 'No se pudieron aplicar los términos';
  end if;
  return result;
end $$;

create function private.order_strengths() returns trigger language plpgsql set search_path=''
as $$
declare
  line record;
  frozen jsonb;
  pending int;
begin
  if new.opened_at is null then
    new.strengths:='{}';
    new.delivered_strengths:='{}';
    return new;
  end if;
  if new.delivered_items is distinct from old.delivered_items then
    -- Delivery always covers all pending items, even from an older client.
    new.delivered_strengths:=old.strengths;
    return new;
  end if;

  -- An older client can still add plain units but cannot silently remove
  -- assigned terms. An explicit {} from a new client clears pending terms.
  delete from private.order_strength_inputs
    where transaction_id=pg_current_xact_id() and table_id=new.table_id
    returning strengths into new.strengths;
  if not found then new.strengths:=old.strengths; end if;
  if jsonb_typeof(new.strengths)<>'object' then raise exception 'Términos inválidos'; end if;
  if exists(
    select from jsonb_each(old.delivered_strengths) d
    where not (new.strengths ? d.key)
  ) then raise exception 'No se pueden quitar términos entregados'; end if;
  for line in select * from jsonb_each(new.strengths) loop
    if not (new.items ? line.key) or jsonb_typeof(line.value)<>'object' or line.value='{}' then
      raise exception 'Verifica el producto y su término';
    end if;
    if exists(select from jsonb_each(line.value) v
      where v.key not in ('light','medium','dark') or jsonb_typeof(v.value)<>'number'
        or v.value::text !~ '^[1-9][0-9]?$') then
      raise exception 'Término o cantidad inválida';
    end if;
    frozen:=coalesce(old.delivered_strengths->line.key,'{}');
    if exists(select from jsonb_each_text(frozen) f
      where coalesce((line.value->>f.key)::int,0)<f.value::int) then
      raise exception 'No se pueden cambiar términos entregados';
    end if;
    -- Unspecified units are implicit. A delivered plain drink cannot be
    -- reassigned a term even if the overall product count stays unchanged.
    select sum(v.value::int-coalesce((frozen->>v.key)::int,0)) into pending
      from jsonb_each_text(line.value) v;
    if pending>(new.items->>line.key)::int-coalesce((old.delivered_items->>line.key)::int,0) then
      raise exception 'Hay más términos que bebidas pendientes. Revisa el pedido.';
    end if;
    -- Disabling a product option never invalidates an existing preparation.
    if not exists(select from public.products where id=line.key and allow_strength)
      and exists(select from jsonb_each_text(line.value) v
        where v.value::int>coalesce((old.strengths->line.key->>v.key)::int,0)) then
      raise exception 'Este producto no admite términos. Actualiza la carta.';
    end if;
  end loop;
  return new;
end $$;

create trigger order_strengths before update of items,delivered_items on public.table_orders
  for each row execute function private.order_strengths();

create function private.receipt_strengths() returns trigger language plpgsql set search_path=''
as $$
begin
  select strengths,delivered_strengths into strict new.strengths,new.delivered_strengths
    from public.table_orders where table_id=new.table_id;
  return new;
end $$;
create trigger visit_strengths before insert on public.visits
  for each row execute function private.receipt_strengths();
create trigger cancellation_strengths before insert on public.order_cancellations
  for each row execute function private.receipt_strengths();

revoke all on function private.receipt_strengths(),private.order_strengths(),
  public.save_strength_product(text,text,text,text,int,boolean,jsonb),
  public.save_strength_order(int,bigint,int,jsonb,bigint,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.save_strength_product(text,text,text,text,int,boolean,jsonb),
  public.save_strength_order(int,bigint,int,jsonb,bigint,jsonb,jsonb) to authenticated;
