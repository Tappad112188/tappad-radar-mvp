-- Acceso exclusivo por backend; no exponer esquema por Data API.
create role tappad_fiscal_backend nologin;
grant usage on schema tappad_fiscal to tappad_fiscal_backend;
grant select on tappad_fiscal.perfiles to tappad_fiscal_backend;
grant insert (cliente_id,tipo,rfc,nombre_fiscal,codigo_postal,regimen,uso_cfdi) on tappad_fiscal.perfiles to tappad_fiscal_backend;
grant update (tipo,rfc,nombre_fiscal,codigo_postal,regimen,uso_cfdi,verificado_en,actualizado_en) on tappad_fiscal.perfiles to tappad_fiscal_backend;
create policy backend_perfil on tappad_fiscal.perfiles to tappad_fiscal_backend using (cliente_id::text=current_setting('tappad.cliente_id',true)) with check (cliente_id::text=current_setting('tappad.cliente_id',true));
-- El backend debe autenticar y resolver la membresía antes de fijar el contexto
-- mediante set_config(..., true) dentro de una transacción. No otorgar este rol a usuarios.
create function tappad_fiscal.invalidar_verificacion() returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if row(new.tipo,new.rfc,new.nombre_fiscal,new.codigo_postal,new.regimen,new.uso_cfdi) is distinct from row(old.tipo,old.rfc,old.nombre_fiscal,old.codigo_postal,old.regimen,old.uso_cfdi) then new.verificado_en=null; end if;
 new.actualizado_en=now(); return new;
end $$;
create trigger perfil_cambio before update on tappad_fiscal.perfiles for each row execute function tappad_fiscal.invalidar_verificacion();
revoke execute on function tappad_fiscal.invalidar_verificacion() from public;
