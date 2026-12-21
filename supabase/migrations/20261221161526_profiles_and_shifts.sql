create extension if not exists btree_gist with schema extensions;
create extension if not exists pg_cron;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id),
  full_name text not null,
  email text not null,
  role text not null default 'employee' check (role in ('employee','admin')),
  hourly_rate numeric(11,2) not null default 0 check (hourly_rate between 0 and 999999999.99)
);
create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  started_at timestamptz not null,
  ended_at timestamptz,
  last_activity_at timestamptz not null default now(),
  auto_closed boolean not null default false,
  hourly_rate numeric(11,2) not null check (hourly_rate between 0 and 999999999.99),
  check (ended_at >= started_at and last_activity_at >= started_at),
  check (not auto_closed or ended_at is not null),
  exclude using gist (user_id with =, tstzrange(started_at, ended_at, '[)') with &&)
);
create unique index one_active_shift on public.shifts(user_id) where ended_at is null;
create index shifts_history on public.shifts(user_id, started_at desc);

alter table public.profiles enable row level security;
alter table public.shifts enable row level security;
revoke all on public.profiles, public.shifts from public, anon, authenticated;
grant select on public.profiles, public.shifts to authenticated;

create function private.is_admin() returns boolean language sql stable security definer set search_path = ''
as $$
  select exists(select 1 from public.profiles where id = (select auth.uid()) and role = 'admin')
$$;
revoke all on function private.is_admin() from public, anon, authenticated;
grant execute on function private.is_admin() to authenticated;
create policy profiles_reader on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));
create policy shifts_reader on public.shifts for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

create function private.sync_profile() returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles(id, full_name, email)
    values (new.id, coalesce(nullif(left(trim(new.raw_user_meta_data->>'full_name'),120),''),'Empleado'), coalesce(new.email,''))
    on conflict (id) do update set email = excluded.email;
  return new;
end $$;
revoke all on function private.sync_profile() from public, anon, authenticated;
create trigger on_profile after insert or update of email on auth.users
  for each row execute function private.sync_profile();
insert into public.profiles(id, full_name, email)
  select id, coalesce(nullif(left(trim(raw_user_meta_data->>'full_name'),120),''),'Empleado'), coalesce(email,'')
  from auth.users on conflict do nothing;

-- Preserve last_activity_at even when the rounded time is earlier.
create function private.expire_shifts(target uuid default null) returns void language sql set search_path = ''
as $$
  update public.shifts
    set auto_closed = true,
        ended_at = greatest(started_at, least(now(),
          date_trunc('hour', last_activity_at + interval '30 minutes', 'America/Bogota')))
    where ended_at is null and last_activity_at <= now() - interval '60 minutes'
      and (target is null or user_id = target)
$$;
revoke all on function private.expire_shifts(uuid) from public, anon, authenticated;
select cron.schedule('willys-close-inactive', '* * * * *', 'select private.expire_shifts()');

create function public.start_shift(p_started_at timestamptz)
returns public.shifts language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  rate numeric;
  result public.shifts;
begin
  select hourly_rate into rate from public.profiles where id = actor for update;
  if not found then raise exception 'Usuario no registrado' using errcode='42501'; end if;
  if p_started_at is null or p_started_at > now() or
      p_started_at < date_trunc('day',now(),'America/Bogota') then
    raise exception 'La entrada debe ser de hoy en Bogotá y no futura';
  end if;
  perform private.expire_shifts(actor);
  if exists(select from public.shifts where user_id = actor and (ended_at is null or ended_at > p_started_at)) then
    raise exception 'La entrada se cruza con otro turno';
  end if;
  insert into public.shifts (user_id, started_at, hourly_rate)
    values (actor, p_started_at, rate) returning * into result;
  return result;
end $$;

create function private.record_activity(finish boolean)
returns public.shifts language plpgsql set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  result public.shifts;
begin
  if actor is null then raise exception 'Sin sesión' using errcode='42501'; end if;
  select * into result from public.shifts where user_id = actor and ended_at is null for update;
  if not found then return null; end if;
  if result.last_activity_at <= now() - interval '60 minutes' then
    perform private.expire_shifts(actor);
    select * into result from public.shifts where id = result.id;
  else
    update public.shifts set
      ended_at = case when finish then greatest(last_activity_at, now()) end,
      last_activity_at = greatest(last_activity_at, now())
    where id = result.id returning * into result;
  end if;
  return result;
end $$;
revoke all on function private.record_activity(boolean) from public, anon, authenticated;

create function public.touch_shift() returns public.shifts language plpgsql security definer set search_path = ''
as $$ begin return private.record_activity(false); end $$;
create function public.end_shift() returns public.shifts language plpgsql security definer set search_path = ''
as $$ begin return private.record_activity(true); end $$;

create function public.set_hourly_rate(p_user_id uuid, p_rate numeric)
returns public.profiles language plpgsql security definer set search_path = ''
as $$
declare result public.profiles;
begin
  if not private.is_admin() then raise exception 'Solo administración' using errcode='42501'; end if;
  if p_rate is null or p_rate not between 0 and 999999999.99 or round(p_rate,2) <> p_rate then
    raise exception 'Tarifa no válida';
  end if;
  update public.profiles set hourly_rate = p_rate where id = p_user_id returning * into result;
  if not found then raise exception 'Perfil no encontrado'; end if;
  return result;
end $$;

revoke all on function public.start_shift(timestamptz), public.touch_shift(), public.end_shift(),
  public.set_hourly_rate(uuid,numeric) from public, anon, authenticated;
grant execute on function public.start_shift(timestamptz), public.touch_shift(), public.end_shift(),
  public.set_hourly_rate(uuid,numeric) to authenticated;
