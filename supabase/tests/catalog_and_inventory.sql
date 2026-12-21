begin;
do $$
declare
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  n int;
  v bigint;
  o public.table_orders;
  p public.products;
  i public.ingredients;
  j public.ingredients;
begin
  select table_id,version into strict n,v from public.table_orders where opened_at is null limit 1 for update;
  insert into auth.users(id,email) values(a,a||'@example.invalid'),(b,b||'@example.invalid');
  update public.profiles set role='admin' where id=a;
  perform set_config('request.jwt.claim.sub',a::text,true);
  set local role authenticated;
  i:=public.save_ingredient(null,a::text,'g',2,100);
  j:=public.save_ingredient(null,b::text,'ml',10,0);
  j:=public.adjust_stock(j.id,15,'Entrada');
  assert i.stock=100 and j.stock=15;
  p:=public.save_product(null,'Prueba','Test','',1000,jsonb_build_object(i.id,10.5));
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert not exists(select from public.ingredients);
  assert not exists(select from public.recipes);
  assert not exists(select from public.stock_movements);
  begin
    perform public.adjust_stock(i.id,10,'empleado');
    assert false;
  exception when insufficient_privilege then null; end;
  perform public.start_shift(now());
  o:=public.update_order(n,v,'save',1,jsonb_build_object(p.id,2),2000);
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert (select stock=79 from public.ingredients where id=i.id);
  perform public.save_product(p.id,'Nuevo','Test','',2000,jsonb_build_object(j.id,10));
  begin
    perform public.update_order(n,v+1,'save',1,jsonb_build_object(p.id,4),4000);
    assert false;
  exception when raise_exception then assert sqlerrm like 'Stock insuficiente%'; end;
  assert (select stock=15 from public.ingredients where id=j.id);
  o:=public.update_order(n,v+1,'save',1,jsonb_build_object(p.id,3),3000);
  assert o.total=3000 and (o.unit_prices->>p.id)::int=1000;
  assert (select stock=5 from public.ingredients where id=j.id);
  o:=public.update_order(n,v+2,'save',1,jsonb_build_object(p.id,1),1000);
  assert (select stock=15 from public.ingredients where id=j.id);
  assert (select stock=89.5 from public.ingredients where id=i.id);
  o:=public.cancel_order(n,v+3,'Corrección');
  assert (select stock=100 from public.ingredients where id=i.id);
  begin
    perform public.update_order(n,v+4,'save',1,jsonb_build_object(p.id,1),1000);
    assert false;
  exception when raise_exception then assert sqlerrm like 'Los precios cambiaron%'; end;
  o:=public.update_order(n,v+4,'save',1,jsonb_build_object(p.id,1),2000);
  o:=public.update_order(n,v+5,'deliver');
  perform public.save_product(p.id,'Nuevo','Test','',3000,'{}');
  o:=public.pay_order(n,v+6,(public.open_cash(0)).id,'transfer',2000);
  assert (select stock=5 from public.ingredients where id=j.id);
  assert (select revenue=2000 and active_units=0 from public.product_stats() where id=p.id);
  o:=public.update_order(n,v+7,'save',1,jsonb_build_object(p.id,1),3000);
  assert (select stock=5 from public.ingredients where id=j.id);
  assert (select count(*)=4 from public.stock_movements where ingredient_id=j.id);
end $$;
select 'ok' as inventory_checks;
rollback;
