begin;
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  s public.shifts;
  t timestamptz := date_trunc('hour',now())-interval '3 hours';
begin
  insert into auth.users(id,email,raw_user_meta_data) values
    (a,a||'@example.invalid','{"full_name":"Test","role":"admin"}'),(b,b||'@example.invalid','{}');
  assert (select role='employee' and full_name='Test' from public.profiles where id=a);
  update public.profiles set role='admin' where id=b;
  assert not has_function_privilege('anon','public.start_shift(timestamptz)','EXECUTE');
  assert not has_table_privilege('authenticated','public.shifts','INSERT');
  perform set_config('request.jwt.claim.sub',a::text,true);
  set local role authenticated;
  assert (select count(*)=1 from public.profiles);
  begin
    perform public.set_hourly_rate(a,100);
    raise exception 'Unauthorized';
  exception when insufficient_privilege then null; end;
  begin
    perform public.start_shift(now()+interval '1 minute');
    assert false;
  exception when raise_exception then assert sqlerrm like 'La entrada%'; end;
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert (select count(*)=2 from public.profiles where id in (a,b));
  perform public.set_hourly_rate(a,9000);
  perform set_config('request.jwt.claim.sub',a::text,true);
  s := public.start_shift(now());
  assert s.hourly_rate=9000;
  begin
    perform public.start_shift(now());
    assert false;
  exception when raise_exception then assert sqlerrm like 'La entrada%'; end;
  s := public.touch_shift();
  assert s.ended_at is null and s.id is not null;
  s := public.end_shift();
  assert not s.auto_closed and s.ended_at is not null;
  reset role;
  insert into public.shifts(user_id, started_at,last_activity_at,hourly_rate) values (a,t,t+interval '31 minutes',9000);
  set local role authenticated;
  s := public.touch_shift();
  assert s.auto_closed and s.ended_at=t+interval '1 hour' and s.last_activity_at=t+interval '31 minutes';
  reset role;
  insert into public.shifts(user_id, started_at,last_activity_at,hourly_rate) values (a,t+interval '65 minutes',t+interval '70 minutes',9000);
  perform private.expire_shifts(a);
  assert (select auto_closed and ended_at=started_at from public.shifts where user_id=a and started_at=t+interval '65 minutes');
end $$;
select 'ok' as checks;
rollback;
