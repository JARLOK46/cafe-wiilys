-- One register per venue. Financial metadata never appears in the shared visits feed.
create table public.cash_sessions (
  id uuid primary key default gen_random_uuid(),
  opened_at timestamptz not null default clock_timestamp(),
  opened_by text not null,
  opened_by_id uuid not null,
  opening_cash bigint not null check(opening_cash between 0 and 999999999999),
  cash_total bigint not null default 0 check(cash_total>=0),
  transfer_total bigint not null default 0 check(transfer_total>=0),
  payment_count int not null default 0 check(payment_count>=0),
  expected_cash bigint not null check(expected_cash=opening_cash+cash_total),
  closed_at timestamptz,
  closed_by text,
  closed_by_id uuid,
  counted_cash bigint check(counted_cash between 0 and 999999999999),
  difference bigint,
  note text check(length(note)<=500),
  check (
    (closed_at is null and closed_by is null and closed_by_id is null
      and counted_cash is null and difference is null and note is null)
    or (closed_at is not null and closed_at>=opened_at and closed_by is not null and closed_by_id is not null
      and counted_cash is not null and difference is not null and difference=counted_cash-expected_cash)
  )
);
create unique index one_open_cash_session on public.cash_sessions((true)) where closed_at is null;
create index cash_session_history on public.cash_sessions(opened_at desc);
create table public.cash_payments (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null unique references public.visits(id),
  cash_session_id uuid not null references public.cash_sessions(id),
  table_id smallint not null references public.dining_tables(id),
  payment_method text not null check(payment_method in ('cash','transfer')),
  total bigint not null check(total>0),
  paid_by text not null,
  paid_by_id uuid not null,
  closed_at timestamptz not null
);
create index cash_payment_history on public.cash_payments(cash_session_id,closed_at desc);
create index cash_payments_table on public.cash_payments(table_id);
alter table public.cash_sessions enable row level security;
alter table public.cash_payments enable row level security;
revoke all on public.cash_sessions,public.cash_payments from public,anon,authenticated;
grant select on public.cash_sessions,public.cash_payments to authenticated;
create policy cash_read on public.cash_sessions for select to authenticated using (
  (select private.is_admin()) or (
    closed_at is null and exists (
      select from public.shifts where user_id=(select auth.uid()) and ended_at is null
        and last_activity_at>now()-interval '60 minutes'
    )
  )
);
-- The session policy also applies to this subquery.
create policy payments_read on public.cash_payments for select to authenticated
  using (exists(select from public.cash_sessions s where s.id=cash_session_id));

-- Order of locks: venue gate, shift, session, table. Only opening and closing
-- take the exclusive gate, so normal orders at different tables run concurrently.
create function private.cash_operator() returns text language plpgsql set search_path=''
as $$
declare
  actor uuid:=auth.uid();
  person text;
  admin boolean;
  activity timestamptz;
begin
  select full_name,role='admin' into person,admin from public.profiles where id=actor;
  if not found then raise exception 'Sin perfil' using errcode='42501'; end if;
  if not admin then
    select last_activity_at into activity from public.shifts
      where user_id=actor and ended_at is null for update;
    if not found or activity<=clock_timestamp()-interval '60 minutes' then
      raise exception 'Se requiere turno activo' using errcode='42501';
    end if;
  end if;
  return person;
end $$;
revoke all on function private.cash_operator() from public,anon,authenticated;

create function public.open_cash(p_opening_cash bigint)
returns public.cash_sessions language plpgsql security definer set search_path=''
as $$
declare
  person text;
  result public.cash_sessions;
begin
  perform pg_advisory_xact_lock(887041,2);
  person:=private.cash_operator();
  if p_opening_cash is null or p_opening_cash not between 0 and 999999999999 then
    raise exception 'Base de caja no válida';
  end if;
  if exists(select from public.cash_sessions where closed_at is null) then
    raise exception 'Ya hay una caja abierta';
  end if;
  insert into public.cash_sessions(opening_cash,expected_cash,opened_by,opened_by_id)
    values(p_opening_cash,p_opening_cash,person,auth.uid()) returning * into result;
  return result;
end $$;

create function public.close_cash(p_session_id uuid,p_counted_cash bigint,p_payment_count int,p_note text default null)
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
  if exists(select from public.table_orders where opened_at is not null) then
    raise exception 'Aún hay mesas ocupadas';
  end if;
  update public.cash_sessions set closed_at=clock_timestamp(),closed_by=person,closed_by_id=auth.uid(),
    counted_cash=p_counted_cash,difference=p_counted_cash-expected_cash,note=nullif(trim(p_note),'')
    where id=p_session_id returning * into result;
  return result;
end $$;

-- Keep the proven visit, inventory and price logic as a private implementation.
alter function public.update_order(int,bigint,text,int,jsonb,bigint) set schema private;
revoke all on function private.update_order(int,bigint,text,int,jsonb,bigint) from public,anon,authenticated;
create function public.update_order(p_table_id int,p_version bigint,p_action text,
  p_guests int default null,p_items jsonb default null,p_expected_total bigint default null)
returns public.table_orders language plpgsql security definer set search_path=''
as $$
begin
  if p_action is null or p_action not in ('save','deliver','cancel') then
    raise exception 'Selecciona el medio de pago para cobrar la mesa';
  end if;
  perform pg_advisory_xact_lock_shared(887041,2);
  perform private.cash_operator();
  return private.update_order(p_table_id,p_version,p_action,p_guests,p_items,p_expected_total);
end $$;

create function public.pay_order(p_table_id int,p_version bigint,p_session_id uuid,p_method text,p_expected_total bigint)
returns public.table_orders language plpgsql security definer set search_path=''
as $$
declare
  person text;
  result public.table_orders;
  receipt public.visits;
begin
  perform pg_advisory_xact_lock_shared(887041,2);
  person:=private.cash_operator();
  if p_method is null or p_method not in ('cash','transfer') then
    raise exception 'Elige efectivo o transferencia';
  end if;
  perform 1 from public.cash_sessions where id=p_session_id and closed_at is null for update;
  if not found then raise exception 'La caja cambió o está cerrada'; end if;
  select * into result from public.table_orders where table_id=p_table_id for update;
  if not found then raise exception 'Mesa inexistente'; end if;
  if result.version is distinct from p_version then
    raise exception 'La mesa cambió. Actualiza el pedido.' using errcode='40001';
  end if;
  if result.delivered_at is null or result.total<=0 or result.items<>result.delivered_items then
    raise exception 'Entrega el pedido antes de cobrar';
  end if;
  if p_expected_total is distinct from result.total then
    raise exception 'El total cambió. Revisa la cuenta antes de cobrar';
  end if;
  result:=private.update_order(p_table_id,p_version,'close');
  select * into strict receipt from public.visits where table_id=p_table_id and version=result.version;
  insert into public.cash_payments(visit_id,cash_session_id,table_id,payment_method,total,paid_by,paid_by_id,closed_at)
    values(receipt.id,p_session_id,p_table_id,p_method,receipt.total,person,auth.uid(),receipt.closed_at);
  update public.cash_sessions set payment_count=payment_count+1,
    cash_total=cash_total+case when p_method='cash' then receipt.total else 0 end,
    expected_cash=expected_cash+case when p_method='cash' then receipt.total else 0 end,
    transfer_total=transfer_total+case when p_method='transfer' then receipt.total else 0 end
    where id=p_session_id;
  return result;
end $$;

revoke all on function public.open_cash(bigint),public.close_cash(uuid,bigint,int,text),
  public.pay_order(int,bigint,uuid,text,bigint),public.update_order(int,bigint,text,int,jsonb,bigint)
  from public,anon,authenticated;
grant execute on function public.open_cash(bigint),public.close_cash(uuid,bigint,int,text),
  public.pay_order(int,bigint,uuid,text,bigint),public.update_order(int,bigint,text,int,jsonb,bigint)
  to authenticated;
alter publication supabase_realtime add table public.cash_sessions,public.cash_payments;
