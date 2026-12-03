-- Candidato: aplicar despues de 002 en entorno aislado.
-- No reconstruye ciclos historicos agotados ni levanta suspensiones.
begin;
CREATE OR REPLACE FUNCTION tappad_internal.registrar_pago_comercial(p_sub bigint, p_pid text, p_fecha timestamp with time zone, p_monto numeric, p_preapproval text)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s public.suscripciones_tappad%rowtype; pl public.planes_tappad%rowtype; r public.pagos_tappad%rowtype;
begin
 if session_user not in ('tappad_login_activacion','tappad_login_edge') or current_user<>'tappad_activador_privado' or p_pid is null or p_pid !~ '^[0-9]{1,32}$' or p_fecha is null or p_fecha>now() or p_monto is null or p_preapproval is null then raise exception 'registro_no_autorizado'; end if;
 perform pg_catalog.pg_advisory_xact_lock((select cliente_id from public.suscripciones_tappad where id=p_sub));
 select * into strict s from public.suscripciones_tappad where id=p_sub and proveedor_cobro='mercadopago_produccion' and referencia_externa=p_preapproval and estado in ('pendiente','activa','vencida') for update;
 select * into strict pl from public.planes_tappad where id=s.plan_id;
 if not ((pl.id=1 and pl.periodicidad='mensual' and pl.precio_mxn=449) or (pl.id=3 and pl.periodicidad='anual' and pl.precio_mxn=4490)) or p_monto is distinct from pl.precio_mxn then raise exception 'plan_invalido'; end if;
 -- La disponibilidad de nuevas contrataciones no condiciona pagos existentes.
 insert into public.pagos_tappad(suscripcion_id,monto_mxn,estado,proveedor_cobro,referencia_externa,fecha_pago) values(s.id,p_monto,'pagado','mercadopago_produccion',p_pid,p_fecha) on conflict(proveedor_cobro,referencia_externa) do nothing;
 select * into strict r from public.pagos_tappad where proveedor_cobro='mercadopago_produccion' and referencia_externa=p_pid;
 if r.suscripcion_id is distinct from s.id or r.monto_mxn is distinct from p_monto or r.estado<>'pagado' or r.fecha_pago is distinct from p_fecha then raise exception 'pago_inconsistente'; end if;
 return r.id;
end $function$;
CREATE OR REPLACE FUNCTION tappad_internal.tappad_aplicar_activacion_comercial(p_cliente bigint, p_suscripcion bigint, p_pago bigint, p_inicio timestamp with time zone, p_fin timestamp with time zone, p_evidencia jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
 v_sub public.suscripciones_tappad%ROWTYPE;
 v_pago public.pagos_tappad%ROWTYPE;
 v_plan public.planes_tappad%ROWTYPE;
 v_activacion bigint;
 v_fin_anterior timestamptz;
 v_acceso public.acceso_comercial_tappad%rowtype;
BEGIN
 IF session_user not in ('tappad_login_activacion','tappad_login_edge') or current_user<>'tappad_activador_privado' THEN RETURN false; END IF;
 IF p_cliente IS NULL OR p_suscripcion IS NULL OR p_pago IS NULL
    OR p_inicio IS NULL OR p_fin IS NULL OR p_evidencia IS NULL
    OR p_inicio > transaction_timestamp()
    OR p_fin <= transaction_timestamp() OR p_fin <= p_inicio
    OR p_evidencia->>'verificacion_remota' IS DISTINCT FROM 'confirmada'
    OR p_evidencia->>'entorno' IS DISTINCT FROM 'produccion'
    OR nullif(p_evidencia->>'seller_id','') IS NULL THEN
   RETURN false;
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(p_cliente);
 SELECT * INTO v_sub FROM public.suscripciones_tappad
  WHERE id=p_suscripcion AND cliente_id=p_cliente
  FOR UPDATE;
 IF NOT FOUND OR v_sub.proveedor_cobro IS DISTINCT FROM 'mercadopago_produccion'
    OR v_sub.estado NOT IN ('pendiente','prueba','activa','vencida') OR
    nullif(btrim(v_sub.referencia_externa),'') IS NULL THEN RETURN false; END IF;
 SELECT * INTO v_plan FROM public.planes_tappad WHERE id=v_sub.plan_id;
 IF NOT FOUND OR NOT ((v_plan.id=1 AND v_plan.periodicidad='mensual' AND v_plan.precio_mxn=449) OR (v_plan.id=3 AND v_plan.periodicidad='anual' AND v_plan.precio_mxn=4490)) THEN RETURN false; END IF;
 -- Bloqueo adquirido antes de bloquear la suscripcion.
 SELECT * INTO v_acceso FROM public.acceso_comercial_tappad WHERE cliente_id=p_cliente FOR UPDATE;
 IF FOUND AND v_acceso.estado<>'prueba' THEN
   IF v_acceso.suscripcion_id IS DISTINCT FROM p_suscripcion OR v_acceso.estado NOT IN ('habilitado') THEN RETURN false; END IF;
   v_fin_anterior := v_acceso.vigente_hasta;
 END IF;
 -- El periodo se deriva de la periodicidad del plan, no del cliente.
 IF p_fin <> (p_inicio + CASE v_plan.periodicidad
     WHEN 'mensual' THEN interval '1 month'
     WHEN 'anual' THEN interval '1 year' END) THEN RETURN false; END IF;
 SELECT * INTO v_pago FROM public.pagos_tappad
  WHERE id=p_pago AND suscripcion_id=p_suscripcion FOR UPDATE;
 IF NOT FOUND OR v_pago.estado <> 'pagado'
    OR v_pago.proveedor_cobro IS DISTINCT FROM 'mercadopago_produccion'
    OR nullif(btrim(v_pago.referencia_externa),'') IS NULL
    OR v_pago.monto_mxn IS DISTINCT FROM v_plan.precio_mxn
    OR v_pago.fecha_pago IS NULL OR v_pago.fecha_pago > transaction_timestamp()
    OR v_pago.fecha_pago + (CASE v_plan.periodicidad WHEN 'mensual' THEN interval '1 month' WHEN 'anual' THEN interval '1 year' END) <= transaction_timestamp()
    OR p_inicio IS DISTINCT FROM greatest(v_pago.fecha_pago,coalesce(v_fin_anterior,v_pago.fecha_pago))

    OR p_evidencia->>'payment_id' IS DISTINCT FROM v_pago.referencia_externa
    OR p_evidencia->>'preapproval_id' IS DISTINCT FROM v_sub.referencia_externa THEN
   RETURN false;
 END IF;
 -- La clave UNIQUE(pago_id) protege contra aplicaciones duplicadas.
 -- No se sobreescribe una activacion existente: requiere conciliacion manual.
 IF EXISTS (SELECT 1 FROM public.activaciones_comerciales_tappad
            WHERE pago_id=p_pago) THEN RETURN false; END IF;
 INSERT INTO public.activaciones_comerciales_tappad
 (cliente_id,suscripcion_id,pago_id,periodo_inicio,periodo_fin,estado,evidencia_proveedor)
 VALUES (p_cliente,p_suscripcion,p_pago,p_inicio,p_fin,'aplicada',p_evidencia)
 RETURNING id INTO v_activacion;
 UPDATE public.suscripciones_tappad
 SET estado='activa',fin_periodo=p_fin,actualizado_en=transaction_timestamp()
 WHERE id=p_suscripcion;
 INSERT INTO public.acceso_comercial_tappad
 (cliente_id,suscripcion_id,estado,origen,habilitado_desde,vigente_hasta,ultima_verificacion,actualizado_en)
 VALUES (p_cliente,p_suscripcion,'habilitado','mercadopago_produccion',
         p_inicio,p_fin,transaction_timestamp(),transaction_timestamp())
 ON CONFLICT (cliente_id) DO UPDATE
 SET suscripcion_id=EXCLUDED.suscripcion_id,estado=EXCLUDED.estado,
 origen=EXCLUDED.origen,habilitado_desde=EXCLUDED.habilitado_desde,
 vigente_hasta=EXCLUDED.vigente_hasta,ultima_verificacion=EXCLUDED.ultima_verificacion,
 actualizado_en=EXCLUDED.actualizado_en
 WHERE acceso_comercial_tappad.estado='prueba' OR (acceso_comercial_tappad.suscripcion_id=EXCLUDED.suscripcion_id AND acceso_comercial_tappad.estado IN ('habilitado') AND acceso_comercial_tappad.vigente_hasta<=EXCLUDED.habilitado_desde);
 IF NOT FOUND THEN RAISE EXCEPTION 'acceso_concurrente'; END IF;
 RETURN v_activacion IS NOT NULL;
END;
$function$;
commit;
