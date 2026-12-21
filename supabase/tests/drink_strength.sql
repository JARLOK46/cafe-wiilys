-- Local only. Test both old and new clients within one transaction.
begin;
do $$
declare
  a uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
  p text; plain text; i uuid; o public.table_orders; s public.cash_sessions;
  first_round jsonb; both_rounds jsonb; invalid jsonb;
begin
  assert (select count(*)=18 from public.products where allow_strength);
  assert not exists(select from public.products where allow_strength<>(category='Café caliente'));
  insert into auth.users(id,email,raw_user_meta_data) values
    (a,a||'@example.invalid','{"full_name":"Admin"}'),(e,e||'@example.invalid','{"full_name":"Employee"}');
  update public.profiles set role='admin' where id=a;
  assert not has_function_privilege('anon','public.save_strength_order(int,bigint,int,jsonb,bigint,jsonb,jsonb)','execute');
  assert not has_table_privilege('authenticated','private.order_strength_inputs','insert,select,update,delete');
  assert not has_function_privilege('anon','public.save_strength_product(text,text,text,text,int,boolean,jsonb)','execute');
  perform set_config('request.jwt.claim.sub',e::text,true);
  set local role authenticated;
  begin
    perform public.save_strength_product(null,'Coffee','Test','',1000,true);
    assert false;
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  i:=(public.save_ingredient(null,a::text,'g',0,100)).id;
  p:=(public.save_strength_product(null,'Coffee','Test','',1000,true,jsonb_build_object(i,10))).id;
  plain:=(public.save_product(null,'Food','Test','',1000)).id;
  assert (public.save_product(p,'Coffee','Test','',1000)).allow_strength;
  s:=public.open_cash(0);
  first_round:=jsonb_build_object(p,'{"light":1,"medium":1}'::jsonb);
  both_rounds:=jsonb_build_object(p,'{"light":1,"medium":1,"dark":1}'::jsonb);
  for invalid in select unnest(array[
    '[]'::jsonb,'null'::jsonb,jsonb_build_object(plain,'{"dark":1}'::jsonb),
    jsonb_build_object('unknown','{"dark":1}'::jsonb),jsonb_build_object(p,'{}'::jsonb),
    jsonb_build_object(p,'{"dark":2}'::jsonb),jsonb_build_object(p,'{"dark":0}'::jsonb),
    jsonb_build_object(p,'{"dark":"1"}'::jsonb),jsonb_build_object(p,'{"dark":0.5}'::jsonb),
    jsonb_build_object(p,'{"other":1}'::jsonb),jsonb_build_object(p,1),first_round
  ]) loop
    begin
      perform public.save_strength_order(1,0,1,jsonb_build_object(p,1,plain,1),2000,invalid);
      assert false;
    exception when raise_exception then null; end;
  end loop;
  assert (select stock=100 from public.ingredients where id=i);
  -- An active legacy order can be edited before delivery.
  o:=public.update_order(1,0,'save',1,jsonb_build_object(p,3),3000);
  assert o.strengths='{}' and o.delivered_strengths='{}';
  perform set_config('request.jwt.claim.sub',e::text,true);
  begin
    perform public.save_strength_order(1,o.version,1,o.items,3000,first_round);
    assert false;
  exception when insufficient_privilege then null; end;
  perform public.start_shift(now());
  o:=public.save_strength_order(1,o.version,1,o.items,3000,first_round);
  assert o.strengths=first_round and o.version=2;
  o:=public.save_strength_order(1,o.version,1,o.items,3000,'{}');
  assert o.strengths='{}';
  o:=public.save_strength_order(1,o.version,1,o.items,3000,first_round);
  o:=public.update_order(1,o.version,'deliver');
  assert o.delivered_strengths=first_round;
  perform set_config('request.jwt.claim.sub',a::text,true);
  for invalid in select unnest(array['{}'::jsonb,both_rounds,
      jsonb_build_object(p,'{"light":2}'::jsonb)]) loop
    begin
      perform public.save_strength_order(1,o.version,1,o.items,3000,invalid);
      assert false;
    exception when raise_exception then null; end;
  end loop;
  begin
    perform public.save_strength_order(1,1,1,o.items,3000,first_round);
    assert false;
  exception when serialization_failure then null; end;
  o:=public.save_strength_order(1,o.version,1,jsonb_build_object(p,4),4000,both_rounds);
  assert o.delivered_strengths=first_round and o.strengths=both_rounds;
  assert (select stock=60 from public.ingredients where id=i);
  -- Turning off terms and changing the price must not rewrite the open bill.
  perform public.save_strength_product(p,'Coffee','Test','',2000,false);
  begin
    perform public.save_strength_order(1,o.version,1,jsonb_build_object(p,5),5000,
      jsonb_build_object(p,'{"light":2,"medium":1,"dark":1}'::jsonb));
    assert false;
  exception when raise_exception then null; end;
  o:=public.update_order(1,o.version,'save',2,o.items,4000);
  assert o.strengths=both_rounds and o.total=4000;
  perform public.cancel_order(1,o.version,'Test cancellation');
  assert exists(select from public.order_cancellations where table_id=1
    and strengths=both_rounds and delivered_strengths=first_round);
  assert (select stock=70 from public.ingredients where id=i);
  assert (select strengths='{}' and delivered_strengths='{}' from public.table_orders where table_id=1);

  perform public.save_strength_product(p,'Coffee','Test','',1000,true);
  o:=public.save_strength_order(14,0,2,jsonb_build_object(p,2),2000,first_round,'{"12":0,"14":0}');
  assert o.bar_seats=array[12,14] and o.strengths=first_round;
  assert (select strengths='{}' from public.table_orders where table_id=12);
  o:=public.update_order(14,o.version,'deliver');
  o:=public.save_strength_order(14,o.version,2,jsonb_build_object(p,3),3000,both_rounds);
  o:=public.update_order(14,o.version,'deliver');
  o:=public.pay_order(14,o.version,s.id,'cash',3000);
  assert o.strengths='{}' and o.delivered_strengths='{}';
  assert exists(select from public.visits where bar_seats=array[12,14] and total=3000
    and strengths=both_rounds and delivered_strengths=both_rounds);
  assert (select stock=40 from public.ingredients where id=i);
  reset role;
  assert not exists(select from private.order_strength_inputs);
end $$;
rollback;
