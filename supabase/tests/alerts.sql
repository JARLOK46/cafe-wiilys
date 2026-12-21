-- Isolated test cluster only (pg_net must be stubbed).
begin;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); t uuid; incident_id uuid; result jsonb;
  e text:='https://fcm.googleapis.com/notification/test'; n int; first_id uuid;
begin
  insert into auth.users(id,email,raw_user_meta_data) values
    (a,a||'@example.invalid','{"full_name":"Ana"}'),(b,b||'@example.invalid','{"full_name":"Bob"}');
  update public.profiles set role='admin' where id=a;
  update private.push_config set secret_hash=encode(sha256(convert_to('mock','UTF8')),'hex');
  insert into public.shifts(user_id,started_at,last_activity_at,hourly_rate)
  values(b,now()-interval '9 hours',now()-interval '56 minutes',0);
  perform set_config('request.jwt.claim.sub',b::text,true);
  set local role authenticated;
  assert public.get_alert_settings() is null;
  begin perform public.set_alert_settings(1,2,3,4); assert false; exception when insufficient_privilege then null; end;
  perform public.subscribe_push(e,repeat('a',87),repeat('b',22));
  assert public.push_enabled(e);
  reset role;
  assert not has_table_privilege('authenticated','private.push_devices','select');
  assert not has_function_privilege('anon','public.get_alerts()','execute');
  update public.table_orders set opened_at=now()-interval '3 hours',ordered_at=now()-interval '11 minutes' where table_id=1;
  perform private.refresh_alerts();
  select token into strict t from private.push_batches;
  set local role anon;
  begin perform public.claim_push(t,'no'); assert false; exception when insufficient_privilege then null; end;
  select jsonb_agg(jsonb_build_object('id',id,'status','sent')) into result from public.claim_push(t,'mock');
  assert jsonb_array_length(result)=3;
  assert not exists(select from public.claim_push(t,'mock'));
  perform public.finish_push(t,result,'mock');
  reset role;
  perform private.refresh_alerts();
  assert not exists(select from private.push_batches);
  set local role authenticated;
  assert (select count(*) from public.get_alerts())=3;
  assert not exists(select from public.get_alerts() where target='staff');
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert (select count(*) from public.get_alerts() where target='staff')=2;
  assert not (public.get_alert_settings() ? 'secret_hash');
  perform public.set_alert_settings(5,10,120,480);
  reset role;
  perform private.refresh_alerts();
  assert (select count(*) from public.get_alerts() where table_id=1 and severity='critical')=1;
  update public.table_orders set delivered_at=now(),delivered_items=items where table_id=1;
  perform private.refresh_alerts();
  assert (select count(*) from public.get_alerts() where table_id=1)=1;
  update public.shifts set auto_closed=true,ended_at=now() where user_id=b;
  select id into strict incident_id from public.get_alerts() where incident;
  perform public.acknowledge_alert(incident_id);
  assert not exists(select from public.get_alerts() where incident);
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert not exists(select from public.get_alerts());
  perform public.unsubscribe_push(e);
  assert not public.push_enabled(e);
end $$;
rollback;
