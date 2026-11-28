begin;
create or replace function tappad_internal.registrar_pago_comercial(p_sub bigint,p_pid text,p_fecha timestamptz,p_monto numeric,p_preapproval text) returns bigint language plpgsql security invoker set search_path='' as $$
declare s public.suscripciones_tappad%rowtype; pl public.planes_tappad%rowtype; r public.pagos_tappad%rowtype;
begin
 if session_user not in ('tappad_login_activacion','tappad_login_edge') or current_user<>'tappad_activador_privado' or p_pid is null or p_pid !~ '^[0-9]{1,32}$' or p_fecha is null or p_fecha>now() or p_monto is null or p_preapproval is null then raise exception 'registro_no_autorizado'; end if;
 select * into strict s from public.suscripciones_tappad where id=p_sub and proveedor_cobro='mercadopago_produccion' and referencia_externa=p_preapproval and estado in ('pendiente','activa','vencida') for update;
 select * into strict pl from public.planes_tappad where id=s.plan_id;
 if not ((pl.id=1 and pl.periodicidad='mensual' and pl.precio_mxn=449) or (pl.id=3 and pl.periodicidad='anual' and pl.precio_mxn=4490)) or p_monto is distinct from pl.precio_mxn then raise exception 'plan_invalido'; end if;
 if pl.activo is not true and not (s.id=5 and s.cliente_id=4 and pl.id=1) then raise exception 'plan_inactivo'; end if;
 insert into public.pagos_tappad(suscripcion_id,monto_mxn,estado,proveedor_cobro,referencia_externa,fecha_pago) values(s.id,p_monto,'pagado','mercadopago_produccion',p_pid,p_fecha) on conflict(proveedor_cobro,referencia_externa) do nothing;
 select * into strict r from public.pagos_tappad where proveedor_cobro='mercadopago_produccion' and referencia_externa=p_pid;
 if r.suscripcion_id is distinct from s.id or r.monto_mxn is distinct from p_monto or r.estado<>'pagado' or r.fecha_pago is distinct from p_fecha then raise exception 'pago_inconsistente'; end if;
 return r.id;
end $$;
revoke all on function tappad_internal.registrar_pago_comercial(bigint,text,timestamptz,numeric,text) from public,anon,authenticated,service_role;
grant execute on function tappad_internal.registrar_pago_comercial(bigint,text,timestamptz,numeric,text) to tappad_activador_privado;
commit;