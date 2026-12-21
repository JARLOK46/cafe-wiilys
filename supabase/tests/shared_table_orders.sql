begin;
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  o public.table_orders;
  t timestamptz;
  i jsonb := '{"cafe-caliente-cafe-tradicional":2}';
  j jsonb := '{"cafe-caliente-cafe-tradicional":3}';
  bad jsonb;
  v bigint;
  n int;
begin
  -- Fixture sin precio, independiente de la carta vigente. El rollback la revierte.
  update public.products set price=null where id='cervezas-poker';
  select table_id,version into strict n,v from public.table_orders where opened_at is null limit 1 for update;
  insert into auth.users(id,email,raw_user_meta_data) values
    (a,a||'@example.invalid','{"full_name":"Test"}'),(b,b||'@example.invalid','{}');
  update public.profiles set role='admin' where id=b;
  assert not has_function_privilege('anon','public.update_order(int,bigint,text,int,jsonb,bigint)','EXECUTE');
  assert not has_table_privilege('authenticated','public.table_orders','UPDATE');
  assert not has_table_privilege('anon','public.visits','SELECT');
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  set local role authenticated;
  assert not exists(select from public.table_orders);
  perform set_config('request.jwt.claim.sub',a::text,true);
  begin
    perform public.update_order(n,v,'save',2,i);
    assert false;
  exception when insufficient_privilege then null; end;
  perform public.start_shift(now());
  foreach bad in array array['{"x":1}'::jsonb,'{"cervezas-poker":1}'::jsonb,
    '{"cafe-caliente-cafe-tradicional":-1}'::jsonb,'{"cafe-caliente-cafe-tradicional":"1"}'::jsonb] loop
    begin
      perform public.update_order(n,v,'save',2,bad);
      assert false;
    exception when raise_exception then null; end;
  end loop;
  o := public.update_order(n,v,'save',2,i);
  t := o.ordered_at;
  assert o.total=8000 and o.ordered_by='Test' and t is not null;
  perform set_config('request.jwt.claim.sub',b::text,true);
  o := public.update_order(n,v+1,'save',3,i);
  assert o.ordered_at=t and o.ordered_by='Test';
  begin
    perform public.update_order(n,v+2,'close');
    assert false;
  exception when raise_exception then null; end;
  o := public.update_order(n,v+2,'deliver');
  assert o.delivered_at is not null;
  o := public.update_order(n,v+3,'save',3,j);
  assert o.ordered_by='Test' and o.ordered_at>t and o.delivered_at is null;
  begin
    perform public.update_order(n,v+4,'cancel');
    assert false;
  exception when raise_exception then null; end;
  begin
    perform public.update_order(n,v+4,'save',3,'{}');
    assert false;
  exception when raise_exception then null; end;
  o := public.update_order(n,v+4,'save',3,i);
  assert o.ordered_at=t and o.delivered_at is not null;
  o := public.pay_order(n,v+5,(public.open_cash(0)).id,'cash',8000);
  assert o.version=v+6 and o.opened_at is null;
  assert exists(select from public.visits where table_id=n and version=v+6 and total=8000 and guests=3);
  begin
    perform public.update_order(n,v,'save',2,i);
    assert false;
  exception when serialization_failure then null; end;
  assert exists(select from public.visits where table_id=n and version=v+6
    and unit_prices->>'cafe-caliente-cafe-tradicional'='4000');
  begin
    perform public.update_order(n,v+6,'save',2,'{}');
    assert false;
  exception when raise_exception then null; end;
  o := public.update_order(n,v+6,'save',2,i);
  assert o.version=v+7 and o.opened_at is not null and o.ordered_at is not null;
  begin
    perform public.cancel_order(n,v+6,'Corrección');
    assert false;
  exception when serialization_failure then null; end;
  o := public.cancel_order(n,v+7,'Corrección');
  assert o.version=v+8 and o.opened_at is null and o.items='{}' and o.total=0 and o.unit_prices is null;
  assert not exists(select from public.visits where table_id=n and version=v+8);
  begin
    perform public.cancel_order(n,v+8,'Corrección');
    assert false;
  exception when raise_exception then null; end;
end $$;
select 'ok' as checks;
rollback;
