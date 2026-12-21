-- Run on an isolated database with no active cash session or occupied tables.
begin;
do $$
declare
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  n int;
  v bigint;
  s public.cash_sessions;
  o public.table_orders;
  pid text;
  items jsonb;
begin
  insert into auth.users(id,email,raw_user_meta_data) values
    (a,a||'@example.invalid','{"full_name":"A"}'),(b,b||'@example.invalid','{"full_name":"B"}');
  update public.profiles set role='admin' where id=a;
  assert not has_function_privilege('authenticated','private.update_order(int,bigint,text,int,jsonb,bigint)','EXECUTE');
  assert not has_function_privilege('anon','public.pay_order(int,bigint,uuid,text,bigint)','EXECUTE');
  assert not has_table_privilege('authenticated','public.cash_sessions','UPDATE');
  assert not has_table_privilege('authenticated','public.cash_payments','INSERT');
  perform set_config('request.jwt.claim.sub',b::text,true);
  set local role authenticated;
  begin
    perform public.open_cash(1); assert false;
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  begin
    perform public.open_cash(-1); assert false;
  exception when raise_exception then null; end;
  pid:=(public.save_product(null,'Test','Test','',1000)).id;
  items:=jsonb_build_object(pid,2);
  select table_id,version into strict n,v from public.table_orders where opened_at is null limit 1;
  o:=public.update_order(n,v,'save',1,items,2000);
  s:=public.open_cash(500);
  assert s.expected_cash=500 and s.opened_by='A';
  begin
    perform public.open_cash(100); assert false;
  exception when raise_exception then null; end;
  begin
    perform public.close_cash(s.id,500,0); assert false;
  exception when raise_exception then assert sqlerrm like '%ocupadas'; end;
  begin
    perform public.pay_order(n,v+1,s.id,'cash',2000); assert false;
  exception when raise_exception then assert sqlerrm like 'Entrega%'; end;
  o:=public.update_order(n,v+1,'deliver');
  begin
    perform public.update_order(n,v+2,'close'); assert false;
  exception when raise_exception then assert sqlerrm like 'Selecciona%'; end;
  begin
    perform public.pay_order(n,v+2,s.id,null,2000); assert false;
  exception when raise_exception then null; end;
  begin
    perform public.pay_order(n,v+2,s.id,'cash',1); assert false;
  exception when raise_exception then null; end;
  begin
    perform public.pay_order(n,v+2,gen_random_uuid(),'cash',2000); assert false;
  exception when raise_exception then null; end;
  perform public.save_product(pid,'Test','Test','',3000);
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert not exists(select from public.cash_sessions);
  perform public.start_shift(now());
  assert exists(select from public.cash_sessions where id=s.id);
  o:=public.pay_order(n,v+2,s.id,'cash',2000);
  assert o.opened_at is null and o.version=v+3;
  begin
    perform public.pay_order(n,v+2,s.id,'cash',2000); assert false;
  exception when serialization_failure then null; end;
  assert (select count(*)=1 from public.cash_payments where cash_session_id=s.id and paid_by='B');
  o:=public.update_order(n,v+3,'save',1,items,6000);
  o:=public.update_order(n,v+4,'deliver');
  o:=public.pay_order(n,v+5,s.id,'transfer',6000);
  begin
    perform public.close_cash(s.id,2000,1); assert false;
  exception when raise_exception then assert sqlerrm like 'Los cobros%'; end;
  s:=public.close_cash(s.id,2000,2,'  Faltante  ');
  assert s.payment_count=2 and s.cash_total=2000 and s.transfer_total=6000;
  assert s.expected_cash=2500 and s.difference=-500 and s.note='Faltante' and s.closed_by='B';
  assert not exists(select from public.cash_sessions where id=s.id);
  assert not exists(select from public.cash_payments where cash_session_id=s.id);
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert exists(select from public.cash_sessions where id=s.id);
  assert (select count(*)=2 from public.cash_payments where cash_session_id=s.id);
  assert (select sum(vs.total)=8000 from public.cash_payments cp join public.visits vs
    on vs.id=cp.visit_id where cp.cash_session_id=s.id);
end $$;
select 'ok' as cash_checks;
rollback;
