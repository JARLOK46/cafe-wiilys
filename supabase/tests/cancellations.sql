-- Isolated DB only, no open register. Test data is rolled back.
begin;
do $$
declare
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  n int;
  v bigint;
  s public.cash_sessions;
  s2 public.cash_sessions;
  o public.table_orders;
  p text;
  i uuid;
  first_order public.table_orders;
begin
  insert into auth.users(id,email,raw_user_meta_data) values
    (a,a||'@example.invalid','{"full_name":"A"}'),(b,b||'@example.invalid','{"full_name":"B"}');
  update public.profiles set role='admin' where id=a;
  assert not has_function_privilege('anon','public.cancel_order(int,bigint,text)','execute');
  assert not has_table_privilege('authenticated','public.order_cancellations','insert');
  perform set_config('request.jwt.claim.sub',a::text,true);
  set local role authenticated;
  select table_id,version into strict n,v from public.table_orders where opened_at is null limit 1;
  i:=(public.save_ingredient(null,a::text,'g',0,100)).id;
  p:=(public.save_product(null,'Test','Test','',1000,jsonb_build_object(i,10))).id;
  o:=public.update_order(n,v,'save',1,jsonb_build_object(p,2),2000);
  perform set_config('request.jwt.claim.sub',b::text,true);
  begin
    perform public.cancel_order(n,o.version,'Sin turno'); assert false;
  exception when insufficient_privilege then null; end;
  perform public.start_shift(now());
  begin
    perform public.cancel_order(n,o.version,'  '); assert false;
  exception when raise_exception then null; end;
  o:=public.cancel_order(n,o.version,'Corrección');
  assert o.version=v+2 and o.opened_at is null;
  assert not exists(select from public.order_cancellations);
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert (select stock=100 from public.ingredients where id=i);
  assert exists(select from public.order_cancellations where table_id=n and version=v+1 and cancelled_by_id=b);
  o:=public.update_order(n,o.version,'save',1,jsonb_build_object(p,2),2000);
  o:=public.update_order(n,o.version,'deliver');
  perform public.save_product(p,'Test','Test','',1300,jsonb_build_object(i,5));
  o:=public.update_order(n,o.version,'save',1,jsonb_build_object(p,3),3000);
  assert (select stock=75 from public.ingredients where id=i);
  perform public.save_product(p,'Test','Test','',1500,jsonb_build_object(i,2));
  perform set_config('request.jwt.claim.sub',b::text,true);
  begin
    perform public.cancel_order(n,o.version,'Mixta'); assert false;
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  o:=public.cancel_order(n,o.version,'Mixta');
  assert o.version=v+6 and o.opened_at is null and o.total=0;
  assert (select stock=80 from public.ingredients where id=i);
  assert exists(select from public.order_cancellations where table_id=n and version=v+5
    and (inventory->0->>'consumed')::numeric=20 and (inventory->0->>'restored')::numeric=5
    and total=3000 and cancelled_by='A' and last_delivery_at is not null);
  begin
    perform public.cancel_order(n,v+5,'Duplicada'); assert false;
  exception when serialization_failure then null; end;
  o:=public.update_order(n,o.version,'save',1,jsonb_build_object(p,1),1500);
  o:=public.update_order(n,o.version,'deliver');
  perform set_config('request.jwt.claim.sub',b::text,true);
  begin
    perform public.cancel_order(n,o.version,'Entregada'); assert false;
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  o:=public.cancel_order(n,o.version,'Entregada');
  assert (select stock=78 from public.ingredients where id=i);
  assert not exists(select from public.visits where table_id=n and version>v);
  s:=public.open_cash(1000);
  o:=public.update_order(n,o.version,'save',1,jsonb_build_object(p,1),1500);
  first_order:=o;
  s:=public.close_cash(s.id,1000,0);
  assert s.payment_count=0 and s.difference=0;
  assert (select t is not distinct from first_order from public.table_orders t where table_id=n);
  assert (select stock=76 from public.ingredients where id=i);
  s2:=public.open_cash(100);
  begin
    perform public.open_cash(0); assert false;
  exception when raise_exception then null; end;
  o:=public.update_order(n,o.version,'deliver');
  first_order:=o;
  s2:=public.close_cash(s2.id,100,0);
  assert (select t is not distinct from first_order from public.table_orders t where table_id=n);
  s:=public.open_cash(500);
  begin
    perform public.pay_order(n,o.version,s2.id,'cash',1500); assert false;
  exception when raise_exception then null; end;
  o:=public.pay_order(n,o.version,s.id,'cash',1500);
  begin
    perform public.cancel_order(n,o.version,'Ya cobrada'); assert false;
  exception when raise_exception then null; end;
  s:=public.close_cash(s.id,2000,1);
  assert s.payment_count=1 and s.expected_cash=2000 and s.difference=0;
  assert (select count(*)=1 from public.cash_payments where cash_session_id=s.id);
  assert (select count(*)=1 from public.visits where table_id=n and version>v);
  assert (select stock=76 from public.ingredients where id=i);
  reset role;
  assert not exists(select from private.order_allocations where table_id=n);
end $$;
select 'ok' as cancellation_checks;
rollback;
