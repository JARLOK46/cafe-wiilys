-- Isolated fixtures only. No dining table or visit should be created or touched.
begin;
do $$
declare
  admin_id uuid:=gen_random_uuid(); employee uuid:=gen_random_uuid();
  p text; plain text; i uuid; items jsonb; terms jsonb;
  a public.takeaway_orders; b public.takeaway_orders; c public.takeaway_orders;
  session public.cash_sessions; later public.cash_sessions;
  key_id uuid:=gen_random_uuid(); original_versions bigint;
begin
  select sum(version) into original_versions from public.table_orders;
  insert into auth.users(id,email,raw_user_meta_data) values
    (admin_id,admin_id||'@example.invalid','{"full_name":"Manager"}'),
    (employee,employee||'@example.invalid','{"full_name":"Employee"}');
  update public.profiles set role='admin' where id=admin_id;
  assert not has_table_privilege('anon','public.takeaway_orders','select');
  assert not has_table_privilege('authenticated','public.takeaway_orders','insert,update,delete');
  assert not has_table_privilege('authenticated','private.takeaway_allocations','select,insert,update,delete');
  assert not has_function_privilege('authenticated','private.finish_takeaway(uuid,bigint,text,text,uuid,text,bigint)','execute');
  assert not has_function_privilege('anon','public.save_takeaway(uuid,bigint,jsonb,jsonb,bigint,text)','execute');
  assert not has_function_privilege('anon','public.pay_takeaway(uuid,bigint,uuid,text,bigint)','execute');
  assert exists(select from pg_publication_tables where pubname='supabase_realtime' and tablename='takeaway_orders');
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  set local role authenticated;
  i:=(public.save_ingredient(null,admin_id::text,'g',0,100)).id;
  p:=(public.save_strength_product(null,'Original','Test','',1000,true,jsonb_build_object(i,10))).id;
  plain:=(public.save_product(null,'Food','Test','',1000)).id;
  items:=jsonb_build_object(p,2);
  terms:=jsonb_build_object(p,'{"light":1,"medium":1}'::jsonb);
  begin
    perform public.save_takeaway(key_id,0,jsonb_build_object(p,11),'{}',11000);
    assert false;
  exception when raise_exception then null; end;
  begin
    perform public.save_takeaway(key_id,0,jsonb_build_object(plain,1),
      jsonb_build_object(plain,'{"light":1}'::jsonb),1000);
    assert false;
  exception when raise_exception then null; end;
  begin
    perform public.save_takeaway(key_id,0,jsonb_build_object(p,1),terms,1000);
    assert false;
  exception when raise_exception then null; end;
  begin
    perform public.save_takeaway(key_id,0,items,terms,1);
    assert false;
  exception when raise_exception then null; end;
  begin
    perform public.save_takeaway(key_id,0,jsonb_build_object('absent',1),'{}',1000);
    assert false;
  exception when raise_exception then null; end;
  assert (select stock=100 from public.ingredients where id=i);
  assert not exists(select from public.takeaway_orders);
  a:=public.save_takeaway(key_id,0,items,terms,2000,'  To go  ');
  assert a.id=key_id and a.note='To go' and a.strengths=terms and a.version=1;
  assert a.reference=(public.save_takeaway(key_id,0,items,terms,2000,'To go')).reference;
  assert (select stock=80 from public.ingredients where id=i);
  perform public.save_strength_product(p,'Renamed','Test','',2000,true,jsonb_build_object(i,20));
  a:=public.save_takeaway(key_id,1,jsonb_build_object(p,3),terms,3000);
  assert a.product_names->>p='Original' and a.version=2 and a.note is null;
  assert (select stock=60 from public.ingredients where id=i);
  begin
    perform public.save_takeaway(key_id,1,items,terms,2000);
    assert false;
  exception when serialization_failure then null; end;
  a:=public.save_takeaway(key_id,2,items,terms,2000);
  assert (select stock=80 from public.ingredients where id=i);
  session:=public.open_cash(100);
  perform set_config('request.jwt.claim.sub',employee::text,true);
  assert not exists(select from public.takeaway_orders);
  begin
    perform public.deliver_takeaway(a.id,a.version);
    assert false;
  exception when insufficient_privilege then null; end;
  perform public.start_shift(now());
  assert exists(select from public.takeaway_orders where id=a.id);
  begin
    perform public.cancel_takeaway(a.id,a.version,'  ');
    assert false;
  exception when raise_exception then null; end;
  a:=public.cancel_takeaway(a.id,a.version,'Customer changed mind');
  assert a.status='cancelled' and a.cancelled_by_id=employee;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  assert (select stock=100 from public.ingredients where id=i);
  perform set_config('request.jwt.claim.sub',employee::text,true);
  b:=public.save_takeaway(gen_random_uuid(),0,items,terms,4000);
  c:=public.save_takeaway(gen_random_uuid(),0,jsonb_build_object(p,1),'{}',2000);
  assert b.reference<>c.reference and b.ordered_by_id=employee;
  b:=public.deliver_takeaway(b.id,b.version);
  assert b.status='delivered' and b.delivered_by_id=employee;
  begin
    perform public.cancel_takeaway(b.id,b.version,'No');
    assert false;
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_takeaway(b.id,b.version,items,terms,4000);
    assert false;
  exception when serialization_failure then null; end;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  assert (select active_units=3 and closed_units=0 from public.product_stats() where id=p);
  perform public.close_cash(session.id,100,0);
  begin
    perform public.pay_takeaway(b.id,b.version,session.id,'transfer',4000);
    assert false;
  exception when raise_exception then null; end;
  later:=public.open_cash(50);
  begin
    perform public.pay_takeaway(c.id,c.version,later.id,'cash',1000);
    assert false;
  exception when raise_exception then null; end;
  assert (select status='pending' from public.takeaway_orders where id=c.id);
  b:=public.pay_takeaway(b.id,b.version,later.id,'transfer',4000);
  assert b.status='paid' and b.delivered_by_id=employee and b.paid_by_id=admin_id;
  c:=public.pay_takeaway(c.id,c.version,later.id,'cash',2000);
  assert c.paid_at=c.delivered_at and c.payment_method='cash';
  begin
    perform public.pay_takeaway(c.id,c.version,later.id,'cash',2000);
    assert false;
  exception when serialization_failure then null; end;
  begin
    perform public.cancel_takeaway(b.id,b.version,'No');
    assert false;
  exception when serialization_failure then null; end;
  assert (select payment_count=2 and cash_total=2000 and expected_cash=2050 and transfer_total=4000
    from public.cash_sessions where id=later.id);
  assert (select count(*)=2 from public.cash_payments where cash_session_id=later.id
    and takeaway_reference in (b.reference,c.reference) and table_id is null and visit_id is null);
  a:=public.save_takeaway(gen_random_uuid(),0,jsonb_build_object(p,1),'{}',2000);
  a:=public.deliver_takeaway(a.id,a.version);
  a:=public.cancel_takeaway(a.id,a.version,'Delivered but unpaid');
  assert a.status='cancelled' and a.delivered_at is not null and a.cancelled_by_id=admin_id;
  assert (select stock=20 from public.ingredients where id=i);
  assert (select active_units=0 and closed_units=3 and revenue=6000 from public.product_stats() where id=p);
  assert not exists(select from public.visits);
  assert (select count(*)=14 and sum(version)=original_versions from public.table_orders);
  reset role;
  assert not exists(select from private.takeaway_allocations);
  update public.takeaway_orders set paid_at=now()-interval '2 days' where id=b.id;
  perform set_config('request.jwt.claim.sub',employee::text,true);
  set local role authenticated;
  assert not exists(select from public.takeaway_orders where id=b.id);
  assert exists(select from public.takeaway_orders where id=c.id);
  reset role;
end $$;
rollback;
