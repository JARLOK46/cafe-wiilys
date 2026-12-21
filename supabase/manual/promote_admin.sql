-- SOLO propietario, en el SQL Editor del proyecto correcto. No ejecutar como migración.
-- En Authentication > Users crea personalmente admin@willys.invalid con contraseña
-- única y Auto Confirm User, sin invitación. Si ya existe, DETENTE: no lo promociones.
-- Copia el UUID de la cuenta recién creada y verificada en lugar del marcador.
-- Si Auth rechaza el dominio, no utilices un buzón ajeno.
do $$
declare
  verified_id constant uuid := 'REEMPLAZAR_POR_UUID_VERIFICADO';
begin
  update public.profiles p
    set role = 'admin'
    from auth.users u
    where p.id = verified_id and u.id = verified_id and p.role = 'employee'
      and u.email = 'admin@willys.invalid' and u.email_confirmed_at is not null
      and u.deleted_at is null;
  if not found then raise exception 'No se confirmó la cuenta esperada'; end if;
end $$;
