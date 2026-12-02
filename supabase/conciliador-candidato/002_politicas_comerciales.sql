-- Candidato: no ejecutar en produccion antes de la prueba integral.
begin;
alter policy tappad_edge_limite_piloto on public.planes_tappad
 using (session_user <> 'tappad_login_edge' or ((id=1 and periodicidad='mensual' and precio_mxn=449) or (id=3 and periodicidad='anual' and precio_mxn=4490)))
 with check (session_user <> 'tappad_login_edge' or ((id=1 and periodicidad='mensual' and precio_mxn=449) or (id=3 and periodicidad='anual' and precio_mxn=4490)));
alter policy tappad_edge_limite_piloto on public.suscripciones_tappad
 using (session_user <> 'tappad_login_edge' or (proveedor_cobro='mercadopago_produccion' and nullif(btrim(referencia_externa),'') is not null and exists(select 1 from public.planes_tappad pl where pl.id=suscripciones_tappad.plan_id and ((pl.id=1 and pl.periodicidad='mensual' and pl.precio_mxn=449) or (pl.id=3 and pl.periodicidad='anual' and pl.precio_mxn=4490)))))
 with check (session_user <> 'tappad_login_edge' or (proveedor_cobro='mercadopago_produccion' and nullif(btrim(referencia_externa),'') is not null and exists(select 1 from public.planes_tappad pl where pl.id=suscripciones_tappad.plan_id and ((pl.id=1 and pl.periodicidad='mensual' and pl.precio_mxn=449) or (pl.id=3 and pl.periodicidad='anual' and pl.precio_mxn=4490)))));
alter policy tappad_insert_pago_comercial on public.pagos_tappad
 with check (estado='pagado' and proveedor_cobro='mercadopago_produccion' and referencia_externa ~ '^[0-9]{1,32}$' and fecha_pago<=now() and exists(select 1 from public.suscripciones_tappad s join public.planes_tappad pl on pl.id=s.plan_id where s.id=pagos_tappad.suscripcion_id and s.proveedor_cobro='mercadopago_produccion' and s.estado in ('pendiente','activa','vencida') and nullif(btrim(s.referencia_externa),'') is not null and ((pl.id=1 and pl.periodicidad='mensual' and pl.precio_mxn=449) or (pl.id=3 and pl.periodicidad='anual' and pl.precio_mxn=4490)) and pl.precio_mxn=pagos_tappad.monto_mxn));
drop policy tappad_insert_pago_piloto on public.pagos_tappad;
commit;
