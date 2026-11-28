begin;
create or replace function tappad_internal.vencer_piloto() returns boolean language plpgsql security invoker set search_path='' as $$
declare s public.suscripciones_tappad%rowtype; a public.acceso_comercial_tappad%rowtype;
begin
 if session_user <> 'tappad_login_edge' or current_user <> 'tappad_reversion_privada' then raise exception 'identidad_invalida'; end if;
 select * into s from public.suscripciones_tappad where id=5 and cliente_id=4 and proveedor_cobro='mercadopago_produccion' for update;
 if not found or s.estado<>'activa' or s.fin_periodo is null or s.fin_periodo>transaction_timestamp() then return false; end if;
 select * into a from public.acceso_comercial_tappad where cliente_id=4 and suscripcion_id=5 for update;
 if not found or a.vigente_hasta is distinct from s.fin_periodo or a.estado<>'habilitado' then return false; end if;
 update public.suscripciones_tappad set estado='vencida' where id=5;
 -- Conservar fechas y estado de acceso: la elegibilidad exige vigencia futura y suscripcion activa.
 return true;
end; $$;
revoke all on function tappad_internal.vencer_piloto() from public,anon,authenticated,service_role;
grant execute on function tappad_internal.vencer_piloto() to tappad_reversion_privada;
commit;