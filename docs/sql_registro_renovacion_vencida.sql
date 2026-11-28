CREATE OR REPLACE FUNCTION tappad_internal.registrar_pago_piloto(pid text, fecha timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE r public.pagos_tappad%ROWTYPE;
BEGIN
 IF session_user NOT IN ('tappad_login_activacion','tappad_login_edge') OR current_user<>'tappad_activador_privado' OR pid IS NULL OR pid !~ '^[0-9]{1,32}$' OR fecha IS NULL OR fecha>now() THEN RAISE EXCEPTION 'registro_no_autorizado'; END IF;
 PERFORM 1 FROM public.suscripciones_tappad WHERE id=5 AND cliente_id=4 AND plan_id=1 AND proveedor_cobro='mercadopago_produccion' AND referencia_externa='dbc554730f1141a48cf73881a4e9eb96' AND estado IN ('pendiente','activa','vencida') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'piloto_invalido'; END IF;
 INSERT INTO public.pagos_tappad(suscripcion_id,monto_mxn,estado,proveedor_cobro,referencia_externa,fecha_pago) VALUES(5,449,'pagado','mercadopago_produccion',pid,fecha) ON CONFLICT(proveedor_cobro,referencia_externa) DO NOTHING;
 SELECT * INTO STRICT r FROM public.pagos_tappad WHERE proveedor_cobro='mercadopago_produccion' AND referencia_externa=pid;
 IF r.suscripcion_id<>5 OR r.monto_mxn<>449 OR r.estado<>'pagado' OR r.fecha_pago IS DISTINCT FROM fecha THEN RAISE EXCEPTION 'pago_inconsistente'; END IF;
 RETURN r.id;
END $function$
