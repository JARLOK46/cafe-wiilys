-- No endpoint or shared credential is stored in a public table.
create extension if not exists pg_net with schema extensions;
create table private.push_config (
  singleton boolean primary key default true check(singleton),
  delay_minutes int not null default 10 check(delay_minutes between 1 and 1439),
  critical_minutes int not null default 20 check(critical_minutes between delay_minutes+1 and 1440),
  stay_minutes int not null default 120 check(stay_minutes between 1 and 1440),
  shift_minutes int not null default 480 check(shift_minutes between 1 and 1440),
  secret_hash text check(secret_hash ~ '^[a-f0-9]{64}$')
);
insert into private.push_config default values;
create table private.alerts (
  id uuid primary key default gen_random_uuid(),
  recipient uuid not null references public.profiles on delete cascade,
  source text not null,
  created_at timestamptz not null default clock_timestamp(),
  title text not null, message text not null, severity text not null,
  target text not null, table_id int,
  incident boolean not null default false,
  admin_only boolean not null default false,
  unique(recipient,source)
);
create table private.push_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  endpoint text unique not null, p256dh text not null, auth text not null,
  registered_at timestamptz not null default clock_timestamp()
);
create index devices_by_owner on private.push_devices(owner_id);
create table private.push_batches (
  token uuid primary key default gen_random_uuid(),
  issued_at timestamptz not null default clock_timestamp(),
  claimed boolean not null default false
);
create table private.push_queue (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references private.push_devices on delete cascade,
  alert_id uuid not null references private.alerts on delete cascade,
  attempts int not null default 0,
  retry_at timestamptz not null default clock_timestamp(),
  batch uuid references private.push_batches on delete set null,
  unique(alert_id,device_id)
);
create index pending_push on private.push_queue(retry_at) where attempts<4;
create index device_queue on private.push_queue(device_id);
alter table private.push_config enable row level security;
alter table private.alerts enable row level security;
alter table private.push_devices enable row level security;
alter table private.push_batches enable row level security;
alter table private.push_queue enable row level security;
revoke all on private.push_config,private.alerts,private.push_devices,private.push_batches,private.push_queue from public,anon,authenticated;

create view private.alert_staff as
  select p.id,p.role, s.id as shift_id,s.last_activity_at
  from public.profiles p left join public.shifts s on s.user_id=p.id and s.ended_at is null
    and s.last_activity_at>now()-interval '60 min'
  where p.role='admin' or s.id is not null;

-- A new key denotes a new episode. Escalation replaces the previous warning.
create view private.alert_conditions as
with issues(source,title,message,severity,target,table_id,admin_only,owner_id) as (
 select concat('wait:',o.table_id,':',extract(epoch from o.ordered_at),':',urgent),
   case when urgent then 'Pedido crítico' else 'Pedido demorado' end,
   concat(d.zone,' · ',coalesce(o.ordered_by,'Servicio'),' · ',floor(extract(epoch from now()-o.ordered_at)/60),' min sin entregar.'),
   case when urgent then 'critical' else 'warning' end,'table',o.table_id::int,false,null::uuid
 from public.table_orders o join public.dining_tables d on o.table_id=d.id cross join private.push_config c
 cross join lateral (select o.ordered_at<=now()-make_interval(mins=>c.critical_minutes) urgent) u
 where o.opened_at is not null and o.delivered_at is null and o.ordered_at<=now()-make_interval(mins=>c.delay_minutes)
 union all
 select concat('stay:',o.table_id,':',extract(epoch from o.opened_at)),'Permanencia prolongada',
   concat(d.zone,' · ',coalesce(o.ordered_by,'Servicio'),' · ',floor(extract(epoch from now()-o.opened_at)/60),' min en mesa.'),
   'warning','table',o.table_id,false,null
 from public.table_orders o join public.dining_tables d on d.id=o.table_id cross join private.push_config c
 where o.opened_at<=now()-make_interval(mins=>c.stay_minutes)
 union all
 select 'product:'||p.id,'Producto agotado',p.name||': ingredientes insuficientes.','critical','products',null,false,null
 from public.products p where p.price is not null and exists (
    select from public.recipes r join public.ingredients i on i.id=r.ingredient_id
    where r.product_id=p.id and i.stock<r.quantity)
 union all
 select concat('idle:',shift_id,':',extract(epoch from last_activity_at)),'Tu turno está por cerrarse',
   'Vuelve a la aplicación para mantener tu turno activo.','critical','profile',null,false,id
 from private.alert_staff where last_activity_at<=now()-interval '55 minutes'
 union all
 select concat('ingredient:',i.id,':',i.stock=0),case when i.stock=0 then 'Ingrediente agotado' else 'Existencias bajas' end,
   concat(i.name,': ',trim_scale(i.stock),' ',i.unit,' disponibles. Mínimo: ',trim_scale(i.minimum),'.'),
   case when i.stock=0 then 'critical' else 'warning' end,'inventory',null,true,null
 from public.ingredients i where i.stock<=i.minimum
 union all
 select 'rate:'||id,'Tarifa pendiente',full_name||' no tiene tarifa por hora.','warning','staff',null,true,null
 from public.profiles where role='employee' and hourly_rate=0
 union all
 select 'overtime:'||s.id,'Jornada prolongada',p.full_name||' superó el límite de jornada.','warning','staff',null,true,null
 from public.shifts s join public.profiles p on s.user_id=p.id cross join private.push_config c
 where s.ended_at is null and s.last_activity_at>now()-interval '60 minutes' and s.started_at<=now()-make_interval(mins=>c.shift_minutes)
)
select s.id recipient,i.* from issues i join private.alert_staff s
 on (not i.admin_only or s.role='admin') and (i.owner_id is null or i.owner_id=s.id);

-- Only events occurring after installation are recorded. Acknowledgment is per admin.
create function private.record_incident() returns trigger language plpgsql security definer set search_path=''
as $$
declare heading text; body text; destination text;
begin
  if tg_table_name='cash_sessions' then
    heading:=case when new.difference<0 then 'Faltante en caja' else 'Sobrante en caja' end;
    body:=concat(new.closed_by,' · Diferencia de $',abs(new.difference),' COP.'); destination:='cash';
  elsif tg_table_name='order_cancellations' then
    heading:='Pedido entregado cancelado'; body:=concat(new.cancelled_by,' · ',new.reason); destination:='cash';
  else
    heading:='Cierre automático de turno'; destination:='staff';
    select full_name||': turno cerrado por inactividad.' into body from public.profiles where id=new.user_id;
  end if;
  insert into private.alerts(recipient,source,title,message,severity,target,incident,admin_only)
    select id,tg_table_name||':'||new.id,heading,body,
      case when destination='cash' then 'critical' else 'warning' end,destination,true,true
    from public.profiles where role='admin' on conflict do nothing;
  return new;
end $$;
create trigger cash_discrepancy after update on public.cash_sessions for each row
 when(old.closed_at is null and new.closed_at is not null and new.difference<>0) execute function private.record_incident();
create trigger delivered_cancel after insert on public.order_cancellations for each row
 when(new.delivered_items<>'{}'::jsonb) execute function private.record_incident();
create trigger shift_expired after update on public.shifts for each row
 when(new.auto_closed and not old.auto_closed) execute function private.record_incident();

create function public.get_alerts() returns table(
 id uuid,title text,message text,severity text,target text,table_id int,created_at timestamptz,incident boolean
) language sql stable security definer set search_path='' as $$
 select a.id,a.title,a.message,a.severity,a.target,a.table_id,a.created_at,a.incident
 from private.alerts a join private.alert_staff s on s.id=a.recipient
 where a.recipient=auth.uid() and (not a.admin_only or s.role='admin')
 order by a.severity,a.created_at desc
$$;
create function public.acknowledge_alert(p_id uuid) returns void language sql security definer set search_path='' as $$
 delete from private.alerts where recipient=auth.uid() and id=p_id and incident and private.is_admin()
$$;
create function public.get_alert_settings() returns jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(c)-'secret_hash'-'singleton' from private.push_config c where private.is_admin()
$$;
create function public.set_alert_settings(p_delay_minutes int,p_critical_minutes int,p_stay_minutes int,p_shift_minutes int)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.is_admin() then raise exception 'Solo administración' using errcode='42501'; end if;
 update private.push_config set delay_minutes=p_delay_minutes,critical_minutes=p_critical_minutes,
   stay_minutes=p_stay_minutes,shift_minutes=p_shift_minutes;
end $$;

create function public.subscribe_push(p_endpoint text,p_p256dh text,p_auth text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-zA-Z0-9-]+\.notify\.windows\.com)/[^[:space:]]+$'
    or length(p_endpoint)>2000 or p_p256dh !~ '^[a-zA-Z0-9_-]{87}=?$' or p_auth !~ '^[a-zA-Z0-9_-]{22}(==)?$'
 then raise exception 'Suscripción no válida'; end if;
 perform 1 from public.profiles where id=auth.uid() for update;
 if not found then raise exception 'Sin perfil'; end if;
 delete from private.push_devices where endpoint=p_endpoint and owner_id=auth.uid()
   and (p256dh<>p_p256dh or auth<>p_auth);
 if (select count(*) from private.push_devices where owner_id=auth.uid() and endpoint<>p_endpoint)>=10
 then raise exception 'Límite de dispositivos'; end if;
 insert into private.push_devices(owner_id,endpoint,p256dh,auth) values(auth.uid(),p_endpoint,p_p256dh,p_auth)
 on conflict(endpoint) do update set p256dh=excluded.p256dh where private.push_devices.owner_id=auth.uid();
 if not found then raise exception 'Desactiva primero la suscripción anterior.'; end if;
end $$;
create function public.unsubscribe_push(p_endpoint text) returns void language sql security definer set search_path='' as $$
 delete from private.push_devices where endpoint=p_endpoint and owner_id=auth.uid()
$$;
create function public.push_enabled(p_endpoint text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from private.push_devices where owner_id=auth.uid() and endpoint=p_endpoint)
$$;

-- Single-use batch token is not sufficient: caller must also hold the Vercel-only secret.
create function private.dispatch_authorized(secret text) returns boolean language sql stable set search_path='' as $$
 select exists(select from private.push_config where secret_hash=encode(sha256(convert_to(secret,'UTF8')),'hex'))
$$;
create function public.claim_push(p_token uuid,p_secret text)
returns table (id uuid,endpoint text,p256dh text,auth text,alert_id uuid,kind text)
language plpgsql security definer set search_path='' as $$
begin
 if not private.dispatch_authorized(p_secret) then raise exception 'Acceso denegado' using errcode='42501'; end if;
 update private.push_batches set claimed=true where token=p_token and not claimed and issued_at>clock_timestamp()-interval '120 seconds';
 if not found then return; end if;
 return query
 with due as (
   select q.id from private.push_queue q join private.alerts a on a.id=q.alert_id
   join private.alert_staff s on s.id=a.recipient
   where (not a.admin_only or s.role='admin') and q.attempts<4 and q.retry_at<=clock_timestamp() and q.batch is null
   order by a.severity,a.created_at limit 25 for update of q skip locked
 ), taken as (
   update private.push_queue q set attempts=attempts+1,batch=p_token,
     retry_at=clock_timestamp()+make_interval(mins=>2*(1<<q.attempts))
   from due where q.id=due.id returning q.*
 )
 select t.id,d.endpoint,d.p256dh,d.auth,t.alert_id,
   case when a.source like 'wait:%' and a.severity='critical' then 'critical' else split_part(a.source,':',1) end
 from taken t join private.push_devices d on d.id=t.device_id join private.alerts a on a.id=t.alert_id;
end $$;
create function public.finish_push(p_token uuid,p_results jsonb,p_secret text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.dispatch_authorized(p_secret) then raise exception 'Acceso denegado' using errcode='42501'; end if;
 perform 1 from private.push_batches where token=p_token and claimed and issued_at>clock_timestamp()-interval '120 seconds' for update;
 if not found then return; end if;
 delete from private.push_devices d using private.push_queue q,jsonb_to_recordset(p_results) r(id uuid,status text)
 where d.id=q.device_id and q.batch=p_token and r.id=q.id and r.status='expired';
 update private.push_queue q set attempts=4 from jsonb_to_recordset(p_results) r(id uuid,status text)
 where q.batch=p_token and r.id=q.id and r.status='sent';
 delete from private.push_batches where token=p_token;
end $$;
create function private.refresh_alerts() returns void language plpgsql set search_path='' as $$
declare batch_id uuid;
begin
 if not pg_try_advisory_xact_lock(887041,3) then return; end if;
 merge into private.alerts a using private.alert_conditions i
 on a.recipient=i.recipient and a.source=i.source
 when matched and a.message<>i.message then update set message=i.message
 when not matched then insert (recipient,source,title,message,severity,target,table_id,admin_only)
 values (i.recipient,i.source,i.title,i.message,i.severity,i.target,i.table_id,i.admin_only);
 delete from private.alerts a where not incident and not exists(
    select from private.alert_conditions i where i.recipient=a.recipient and i.source=a.source);
 delete from private.push_batches where issued_at<=clock_timestamp()-interval '120 seconds';
 if not exists(select from private.push_config where secret_hash is not null) then return; end if;
 insert into private.push_queue(device_id,alert_id)
   select d.id,a.id from private.alerts a join private.push_devices d on a.recipient=d.owner_id
   where a.created_at>=d.registered_at on conflict do nothing;
 if exists(select from private.push_queue q join private.alerts a on a.id=q.alert_id
    join private.alert_staff s on s.id=a.recipient where (not a.admin_only or s.role='admin')
    and q.attempts<4 and q.retry_at<=clock_timestamp() and q.batch is null)
 then
    insert into private.push_batches default values returning token into batch_id;
    perform net.http_post(url=>'https://cafe-willys.vercel.app/api/push/dispatch',
       body=>jsonb_build_object('token',batch_id),timeout_milliseconds=>30000);
 end if;
end $$;
revoke all on private.alert_staff,private.alert_conditions from public,anon,authenticated;
revoke all on function private.refresh_alerts(),private.record_incident(),private.dispatch_authorized(text),
 public.get_alerts(),public.acknowledge_alert(uuid),public.get_alert_settings(),public.set_alert_settings(int,int,int,int),
 public.subscribe_push(text,text,text),public.unsubscribe_push(text),public.push_enabled(text),
 public.claim_push(uuid,text),public.finish_push(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.get_alerts(),public.acknowledge_alert(uuid),public.get_alert_settings(),public.set_alert_settings(int,int,int,int),
 public.subscribe_push(text,text,text),public.unsubscribe_push(text),public.push_enabled(text) to authenticated;
grant execute on function public.claim_push(uuid,text),public.finish_push(uuid,jsonb,text) to anon;
select cron.schedule('willys-actionable-alerts','* * * * *','select private.refresh_alerts()');
