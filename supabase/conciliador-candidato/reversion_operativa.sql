-- Restaurar definiciones anteriores; detener candidato antes de ejecutar.
-- No elimina pagos, activaciones, accesos ni marcas de cancelacion.
begin;
CREATE OR REPLACE FUNCTION tappad_internal.registrar_pago_comercial(p_sub bigint, p_pid text, p_fecha timestamp with time zone, p_monto numeric, p_preapproval text)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
 v_inicio_esperado timestamptz;
BEGIN
 IF p_cliente IS NULL OR p_suscripcion IS NULL OR p_pago IS NULL
    OR p_inicio IS NULL OR p_fin IS NULL OR p_evidencia IS NULL
    OR p_inicio > transaction_timestamp()
    OR p_fin <= transaction_timestamp() OR p_fin <= p_inicio
    OR p_evidencia->>'verificacion_remota' IS DISTINCT FROM 'confirmada'
    OR p_evidencia->>'entorno' IS DISTINCT FROM 'produccion'
    OR nullif(p_evidencia->>'seller_id','') IS NULL THEN
   RETURN false;
 END IF;
 SELECT * INTO v_sub FROM public.suscripciones_tappad
  WHERE id=p_suscripcion AND cliente_id=p_cliente
  FOR UPDATE;
 IF NOT FOUND OR v_sub.proveedor_cobro IS DISTINCT FROM 'mercadopago_produccion'
    OR v_sub.estado NOT IN ('pendiente','prueba','activa','vencida') OR
    nullif(btrim(v_sub.referencia_externa),'') IS NULL THEN RETURN false; END IF;
 SELECT * INTO v_plan FROM public.planes_tappad WHERE id=v_sub.plan_id;
 IF NOT FOUND OR (v_plan.activo IS DISTINCT FROM true AND NOT (v_sub.id=5 AND v_sub.cliente_id=4 AND v_sub.plan_id=1 AND v_sub.referencia_externa='dbc554730f1141a48cf73881a4e9eb96')) OR v_plan.periodicidad NOT IN ('mensual','anual') THEN RETURN false; END IF;
 -- Una renovacion solo extiende el periodo previo; nunca lo acorta
 -- ni crea un hueco o solapamiento entre ciclos.
 SELECT CASE WHEN estado='prueba' THEN NULL ELSE vigente_hasta END INTO v_fin_anterior
 FROM public.acceso_comercial_tappad
 WHERE cliente_id=p_cliente FOR UPDATE;
 IF v_fin_anterior IS NOT NULL THEN
   v_inicio_esperado := v_fin_anterior;
   IF p_inicio <> v_inicio_esperado OR p_fin <= v_fin_anterior THEN
     RETURN false;
   END IF;
 ELSE
   -- Primer ciclo: inicio no puede ser futuro ni arbitrariamente antiguo.
   IF v_sub.estado <> 'prueba' AND p_inicio < transaction_timestamp() - interval '7 days' THEN
     RETURN false;
   END IF;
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
    OR (v_fin_anterior IS NULL AND p_inicio IS DISTINCT FROM v_pago.fecha_pago)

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
 actualizado_en=EXCLUDED.actualizado_en;
 RETURN v_activacion IS NOT NULL;
END;
$function$;
drop policy if exists tappad_insert_pago_piloto on public.pagos_tappad;
create policy tappad_insert_pago_piloto on public.pagos_tappad for insert to tappad_activador_privado with check (((suscripcion_id = 5) AND (monto_mxn = (449)::numeric) AND (estado = 'pagado'::text) AND (proveedor_cobro = 'mercadopago_produccion'::text) AND (referencia_externa ~ '^[0-9]+$'::text) AND (fecha_pago <= now())));
alter policy tappad_edge_limite_piloto on public.suscripciones_tappad using (((SESSION_USER <> 'tappad_login_edge'::name) OR ((proveedor_cobro = 'mercadopago_produccion'::text) AND (referencia_externa IS NOT NULL) AND (((id = 5) AND (cliente_id = 4) AND (plan_id = 1)) OR ((plan_id = ANY (ARRAY[(1)::bigint, (3)::bigint])) AND (EXISTS ( SELECT 1
   FROM planes_tappad pl
  WHERE ((pl.id = suscripciones_tappad.plan_id) AND pl.activo AND (((pl.id = 1) AND (pl.precio_mxn = (449)::numeric) AND (pl.periodicidad = 'mensual'::text)) OR ((pl.id = 3) AND (pl.precio_mxn = (4490)::numeric) AND (pl.periodicidad = 'anual'::text))))))))))) with check (((SESSION_USER <> 'tappad_login_edge'::name) OR ((proveedor_cobro = 'mercadopago_produccion'::text) AND (referencia_externa IS NOT NULL) AND (((id = 5) AND (cliente_id = 4) AND (plan_id = 1)) OR ((plan_id = ANY (ARRAY[(1)::bigint, (3)::bigint])) AND (EXISTS ( SELECT 1
   FROM planes_tappad pl
  WHERE ((pl.id = suscripciones_tappad.plan_id) AND pl.activo AND (((pl.id = 1) AND (pl.precio_mxn = (449)::numeric) AND (pl.periodicidad = 'mensual'::text)) OR ((pl.id = 3) AND (pl.precio_mxn = (4490)::numeric) AND (pl.periodicidad = 'anual'::text)))))))))));
alter policy tappad_edge_limite_piloto on public.planes_tappad using (((SESSION_USER <> 'tappad_login_edge'::name) OR ((id = 1) OR ((id = 3) AND activo)))) with check (((SESSION_USER <> 'tappad_login_edge'::name) OR ((id = 1) OR ((id = 3) AND activo))));
alter policy tappad_insert_pago_comercial on public.pagos_tappad with check (((estado = 'pagado'::text) AND (proveedor_cobro = 'mercadopago_produccion'::text) AND (referencia_externa ~ '^[0-9]{1,32}$'::text) AND (fecha_pago <= now()) AND (EXISTS ( SELECT 1
   FROM (suscripciones_tappad s
     JOIN planes_tappad pl ON ((pl.id = s.plan_id)))
  WHERE ((s.id = pagos_tappad.suscripcion_id) AND (s.proveedor_cobro = 'mercadopago_produccion'::text) AND (s.estado = ANY (ARRAY['pendiente'::text, 'activa'::text, 'vencida'::text])) AND pl.activo AND (pl.id = ANY (ARRAY[(1)::bigint, (3)::bigint])) AND (pl.precio_mxn = pagos_tappad.monto_mxn))))));
revoke execute on function tappad_internal.registrar_cancelacion_externa(bigint,text,text) from tappad_login_edge;
revoke execute on function tappad_internal.avanzar_cursor_conciliacion(bigint,bigint) from tappad_activador_privado;
commit;
