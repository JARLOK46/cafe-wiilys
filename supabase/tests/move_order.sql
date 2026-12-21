-- Isolated PostgreSQL only. Includes mocked push queue and an aged open bill.
begin;
do $$
declare
  a uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
  i uuid; p text; terms jsonb; next_terms jsonb;
  bill public.table_orders; moved public.table_orders; idle public.table_orders;
  alert_ids uuid[]; device uuid; movements bigint; s public.cash_sessions;
begin
  insert into auth.users(id,email,raw_user_meta_data) values
    (a,a||'@example.invalid','{"full_name":"Admin"}'),(e,e||'@example.invalid','{"full_name":"Employee"}');
  update public.profiles set role='admin' where id=a;
  assert not has_function_privilege('anon','public.move_order(int,int,bigint,bigint)','execute');
  assert not has_table_privilege('authenticated','public.order_moves','insert,update,delete');
  assert not has_table_privilege('authenticated','public.table_orders','update');
  perform set_config('request.jwt.claim.sub',a::text,true);
  set local role authenticated;
  i:=(public.save_ingredient(null,a::text,'g',0,100)).id;
  p:=(public.save_strength_product(null,'Coffee','Test','',1000,true,jsonb_build_object(i,10))).id;
  terms:=jsonb_build_object(p,'{"light":1}'::jsonb);
  next_terms:=jsonb_build_object(p,'{"light":1,"dark":1}'::jsonb);
  bill:=public.save_strength_order(1,0,2,jsonb_build_object(p,1),1000,terms);
  bill:=public.update_order(1,bill.version,'deliver');
  bill:=public.save_strength_order(1,bill.version,2,jsonb_build_object(p,2),2000,next_terms);
  perform public.save_strength_product(p,'Coffee','Test','',2000,false,jsonb_build_object(i,30));
  perform public.update_order(2,0,'save',1,jsonb_build_object(p,1),2000);
  begin
    perform public.move_order(1,2,bill.version,1); assert false;
  exception when raise_exception then null; end;
  begin
    perform public.move_order(1,1,bill.version,bill.version); assert false;
  exception when raise_exception then null; end;
  begin
    perform public.move_order(1,12,bill.version,0); assert false;
  exception when raise_exception then null; end;
  begin
    perform public.move_order(3,4,0,0); assert false;
  exception when raise_exception then null; end;
  begin
    perform public.move_order(1,10,bill.version-1,0); assert false;
  exception when serialization_failure then null; end;
  begin
    perform public.move_order(1,10,bill.version,1); assert false;
  exception when serialization_failure then null; end;
  assert not exists(select from public.order_moves);
  assert (select stock=50 from public.ingredients where id=i);
  select count(*) into movements from public.stock_movements;
  reset role;
  update public.table_orders set opened_at=now()-interval '3 hours',ordered_at=now()-interval '25 min',
    previous_ordered_at=now()-interval '2 hours',previous_delivery_at=now()-interval '1 hour'
    where table_id=1 returning * into bill;
  perform private.refresh_alerts();
  select array_agg(id order by id) into alert_ids from private.alerts where table_id=1 and recipient=a;
  assert cardinality(alert_ids)=2;
  insert into private.push_devices(owner_id,endpoint,p256dh,auth)
    values(a,'https://example.invalid/'||a,'mock','mock') returning id into device;
  insert into private.push_queue(device_id,alert_id,attempts) select device,unnest(alert_ids),4;
  perform set_config('request.jwt.claim.sub',e::text,true);
  set local role authenticated;
  begin
    perform public.move_order(1,10,bill.version,0); assert false;
  exception when insufficient_privilege then null; end;
  perform public.start_shift(now());
  assert (select count(*)=2 from public.move_order(1,10,bill.version,0));
  select * into moved from public.table_orders where table_id=10;
  select * into idle from public.table_orders where table_id=1;
  assert moved.version=1 and idle.version=bill.version+1 and idle.opened_at is null
    and idle.items='{}' and idle.strengths='{}' and idle.delivered_strengths='{}'
    and idle.table_stays='[]' and idle.current_table_since is null;
  assert (to_jsonb(moved)-array['table_id','version','current_table_since','table_stays'])=
    (to_jsonb(bill)-array['table_id','version','current_table_since','table_stays']);
  assert moved.table_stays=jsonb_build_array(jsonb_build_object(
    'table_id',1,'started_at',bill.opened_at,'ended_at',moved.current_table_since));
  assert not exists(select from public.order_moves);
  reset role;
  assert (select count(*)=2 from private.order_allocations where table_id=10 and quantity=10);
  assert not exists(select from private.order_allocations where table_id=1);
  assert (select count(*)=2 from private.alerts where table_id=10 and id=any(alert_ids));
  perform private.refresh_alerts();
  assert (select array_agg(id order by id)=alert_ids from private.alerts where table_id=10 and recipient=a);
  assert (select count(*)=2 from private.push_queue where alert_id=any(alert_ids) and attempts=4);
  perform set_config('request.jwt.claim.sub',a::text,true);
  set local role authenticated;
  assert (select count(*)=1 from public.order_moves where moved_by_id=e and from_table=1 and to_table=10);
  perform public.move_order(10,1,moved.version,idle.version);
  select * into bill from public.table_orders where table_id=1;
  assert bill.strengths=next_terms and bill.delivered_strengths=terms;
  assert jsonb_array_length(bill.table_stays)=2
    and (bill.table_stays->1->>'started_at')::timestamptz=moved.current_table_since;
  assert (select count(*)=movements from public.stock_movements);
  assert not exists(select from public.visits);
  assert not exists(select from public.order_cancellations);
  assert not exists(select from public.cash_payments);
  assert not exists(select from public.cash_sessions);
  perform public.cancel_order(1,bill.version,'Return pending only');
  assert (select stock=60 from public.ingredients where id=i);
  assert exists(select from public.order_cancellations where table_stays=bill.table_stays
    and current_table_since=bill.current_table_since and delivered_strengths=terms and strengths=next_terms);
  assert (select table_stays='[]' and current_table_since is null from public.table_orders where table_id=1);
  bill:=public.update_order(2,1,'deliver');
  perform public.move_order(2,11,bill.version,0);
  select * into moved from public.table_orders where table_id=11;
  assert moved.delivered_at=bill.delivered_at and moved.ordered_at=bill.ordered_at;
  s:=public.open_cash(0);
  perform public.pay_order(11,moved.version,s.id,'cash',2000);
  assert (select count(*)=1 from public.cash_payments where table_id=11 and total=2000);
  assert (select count(*)=1 from public.visits where table_id=11 and table_stays=moved.table_stays
    and current_table_since=moved.current_table_since and opened_at=bill.opened_at);
  assert (select stock=60 from public.ingredients where id=i);
  assert (select count(*)=3 from public.order_moves);
  reset role;
  assert not exists(select from private.order_allocations);
end $$;
rollback;
