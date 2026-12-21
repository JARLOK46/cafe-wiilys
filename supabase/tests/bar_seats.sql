-- Isolated database only. No payments or claims remain after rollback.
begin;
do $$
declare
 a uuid:=gen_random_uuid();
 p text; i uuid; o public.table_orders; single_seat public.table_orders; s public.cash_sessions;
begin
 insert into auth.users(id,email,raw_user_meta_data) values(a,a||'@example.invalid','{"full_name":"Admin"}');
 update public.profiles set role='admin' where id=a;
 perform set_config('request.jwt.claim.sub',a::text,true);
 assert not has_function_privilege('anon','public.update_bar_order(int,bigint,int,jsonb,bigint,jsonb)','execute');
 assert not has_table_privilege('authenticated','private.bar_claims','insert');
 set local role authenticated;
 assert (select count(*) from public.dining_tables)=14;
 assert (select seats from public.dining_tables where id=10)=4;
 i:=(public.save_ingredient(null,a::text,'g',0,100)).id;
 p:=(public.save_product(null,'Test','Test','',1000,jsonb_build_object(i,10))).id;
 s:=public.open_cash(0);
 begin
   perform public.update_bar_order(12,0,1,jsonb_build_object(p,1),1000,'{"13":0}');
   assert false;
 exception when raise_exception then null; end;
 begin
   perform public.update_bar_order(14,0,2,jsonb_build_object(p,1),2000,'{"12":0,"14":0}');
   assert false;
 exception when raise_exception then null; end;
 o:=public.update_bar_order(14,0,2,jsonb_build_object(p,2),2000,'{"12":0,"14":0}');
 assert o.bar_seats=array[12,14] and o.guests=2 and o.total=2000;
 assert (select version=1 and opened_at is null from public.table_orders where table_id=12);
 begin
   perform public.update_order(12,1,'save',1,jsonb_build_object(p,1),1000);
   assert false;
 exception when raise_exception then null; end;
 begin
   perform public.update_bar_order(12,1,1,jsonb_build_object(p,1),1000,'{"12":1}');
   assert false;
 exception when serialization_failure then null; end;
 begin
   perform public.update_order(14,1,'save',3,jsonb_build_object(p,3),3000);
   assert false;
 exception when raise_exception then null; end;
 single_seat:=public.update_bar_order(13,0,1,jsonb_build_object(p,1),1000,'{"13":0}');
 assert single_seat.bar_seats=array[13];
 assert (select stock=70 from public.ingredients where id=i);
 o:=public.update_order(14,o.version,'deliver');
 o:=public.pay_order(14,o.version,s.id,'cash',2000);
 assert o.bar_seats='{}' and o.opened_at is null;
 assert (select count(*)=1 from public.visits where bar_seats=array[12,14] and total=2000 and guests=2);
 assert (select payment_count=1 and cash_total=2000 from public.cash_sessions where id=s.id);
 assert (select version=2 from public.table_orders where table_id=12);
 begin
   perform public.update_bar_order(12,0,1,jsonb_build_object(p,1),1000,'{"12":0}');
   assert false;
 exception when serialization_failure then null; end;
 perform public.cancel_order(13,single_seat.version,'Test');
 o:=public.update_bar_order(13,2,3,jsonb_build_object(p,3),3000,'{"12":2,"13":2,"14":3}');
 assert o.bar_seats=array[12,13,14];
 perform public.cancel_order(13,o.version,'Grupo');
 assert (select count(*)=1 from public.order_cancellations where bar_seats=array[12,13,14]);
 assert (select stock=80 from public.ingredients where id=i);
 assert (select count(*)=0 from public.table_orders where opened_at is not null);
 reset role;
 assert not exists(select from private.bar_claims);
end $$;
rollback;
