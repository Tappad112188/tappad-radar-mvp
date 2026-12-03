-- Candidato: ejecutar despues de 002 y 003 en entorno aislado.
begin;
-- Rol sin login, separado de los privilegios de activacion.
create role tappad_cancelacion_privada nologin noinherit;
grant usage on schema public,tappad_internal to tappad_cancelacion_privada;
grant select(id,proveedor_cobro,referencia_externa,renovacion_cancelada_en) on public.suscripciones_tappad to tappad_cancelacion_privada;
grant update(renovacion_cancelada_en) on public.suscripciones_tappad to tappad_cancelacion_privada;
grant select(suscripcion_id,entorno,estado,mercadopago_preapproval_id,idempotency_key) on public.mercadopago_intentos_contratacion_tappad to tappad_cancelacion_privada;
create policy cancelacion_lectura on public.suscripciones_tappad for select to tappad_cancelacion_privada using(proveedor_cobro='mercadopago_produccion');
create policy cancelacion_marca on public.suscripciones_tappad for update to tappad_cancelacion_privada using(proveedor_cobro='mercadopago_produccion') with check(proveedor_cobro='mercadopago_produccion' and renovacion_cancelada_en is not null);
create policy cancelacion_intento on public.mercadopago_intentos_contratacion_tappad for select to tappad_cancelacion_privada using(entorno='produccion' and estado='creado');
grant usage on schema tappad_internal to tappad_login_edge;
create function tappad_internal.registrar_cancelacion_externa(p_sub bigint,p_ref text,p_clave text) returns boolean
language plpgsql security definer set search_path='' as $$
declare n bigint;
begin
 if session_user<>'tappad_login_edge' or current_user<>'tappad_cancelacion_privada' or p_sub is null or p_ref is null or p_clave is null then raise exception 'cancelacion_no_autorizada'; end if;
 update public.suscripciones_tappad s set renovacion_cancelada_en=coalesce(s.renovacion_cancelada_en,transaction_timestamp())
 where s.id=p_sub and s.proveedor_cobro='mercadopago_produccion' and s.referencia_externa=p_ref
 and exists(select 1 from public.mercadopago_intentos_contratacion_tappad i where i.suscripcion_id=s.id and i.entorno='produccion' and i.estado='creado' and i.mercadopago_preapproval_id=p_ref and i.idempotency_key::text=p_clave);
 get diagnostics n=row_count;
 return n=1;
end $$;
revoke all on function tappad_internal.registrar_cancelacion_externa(bigint,text,text) from public,anon,authenticated,service_role;
alter function tappad_internal.registrar_cancelacion_externa(bigint,text,text) owner to tappad_cancelacion_privada;
grant execute on function tappad_internal.registrar_cancelacion_externa(bigint,text,text) to tappad_login_edge;
commit;
