-- Prueba aislada: permisos sinteticos, no migracion productiva.
create role tappad_reversion_privada nologin;
grant tappad_reversion_privada to tappad_login_edge;
grant usage on schema tappad_internal to tappad_reversion_privada;
grant select on suscripciones_tappad,pagos_tappad,acceso_comercial_tappad,activaciones_comerciales_tappad to tappad_reversion_privada;
grant update(id) on suscripciones_tappad to tappad_reversion_privada;
grant update(estado) on pagos_tappad to tappad_reversion_privada;
grant update(estado,actualizado_en) on acceso_comercial_tappad to tappad_reversion_privada;
create policy rev_sub on suscripciones_tappad for all to tappad_reversion_privada using(true) with check(false);
create policy rev_pago on pagos_tappad for all to tappad_reversion_privada using(true) with check(estado in ('reembolsado','contracargo'));
create policy rev_acceso on acceso_comercial_tappad for all to tappad_reversion_privada using(true) with check(estado='suspendido');
create policy rev_activacion on activaciones_comerciales_tappad for select to tappad_reversion_privada using(true);
create table tappad_internal.auditoria_estados_mercadopago(pago_id bigint,suscripcion_id bigint,estado_anterior text,estado_nuevo text,motivo text,evidencia jsonb);
grant insert on tappad_internal.auditoria_estados_mercadopago to tappad_reversion_privada;
CREATE OR REPLACE FUNCTION tappad_internal.conciliar_reversion_pago(p_pago_id bigint, p_suscripcion_id bigint, p_estado_remoto text, p_evidencia jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_pago public.pagos_tappad%rowtype;
  v_sub public.suscripciones_tappad%rowtype;
  v_estado text;
  v_cliente bigint;
  v_acceso public.acceso_comercial_tappad%rowtype;
  v_activaciones_actuales bigint;
begin
  if p_estado_remoto is null
     or p_estado_remoto not in ('refunded','charged_back')
     or p_evidencia is null
     or jsonb_typeof(p_evidencia) <> 'object'
     or p_evidencia->>'origen' <> 'consulta_directa_mercadopago'
     or nullif(btrim(p_evidencia->>'payment_id'),'') is null
     or nullif(btrim(p_evidencia->>'preapproval_id'),'') is null
     or nullif(btrim(p_evidencia->>'seller_id'),'') is null then
    raise exception 'evidencia_de_reversion_invalida';
  end if;
  select * into strict v_sub from public.suscripciones_tappad
    where id=p_suscripcion_id for update;
  -- Orden de bloqueo compartido con la activacion productiva:
  -- suscripcion -> acceso del cliente -> pago.
  v_cliente := v_sub.cliente_id;
  select * into v_acceso from public.acceso_comercial_tappad a
    where a.cliente_id=v_cliente for update;
  select * into strict v_pago from public.pagos_tappad
    where id=p_pago_id and suscripcion_id=p_suscripcion_id for update;
  if v_sub.proveedor_cobro <> 'mercadopago_produccion'
     or v_pago.proveedor_cobro <> 'mercadopago_produccion'
     or v_pago.referencia_externa is distinct from p_evidencia->>'payment_id'
     or v_sub.referencia_externa is distinct from p_evidencia->>'preapproval_id'
     or v_pago.estado not in ('pagado','reembolsado','contracargo') then
    raise exception 'relacion_comercial_invalida';
  end if;
  -- La prueba de seller_id contra el token del vendedor ocurre en el worker
  -- privado, nunca se acepta seller_id del navegador o del webhook.
  v_estado := case p_estado_remoto when 'refunded' then 'reembolsado'
                                 else 'contracargo' end;
  if v_pago.estado in ('reembolsado','contracargo') then
    if v_pago.estado <> v_estado then
      raise exception 'transicion_conflictiva';
    end if;
    return false;
  end if;
  update public.pagos_tappad set estado=v_estado where id=p_pago_id;
  insert into tappad_internal.auditoria_estados_mercadopago
    (pago_id,suscripcion_id,estado_anterior,estado_nuevo,motivo,evidencia)
  values (p_pago_id,p_suscripcion_id,v_pago.estado,v_estado,p_estado_remoto,p_evidencia);
  -- Suspender solamente si el acceso actual se sustenta en ESTE pago.
  -- No invalidar automaticamente periodos posteriores respaldados por otro cobro.
  if v_acceso.cliente_id is not null
     and v_acceso.suscripcion_id=p_suscripcion_id
     and v_acceso.estado='habilitado' then
    select count(*) into v_activaciones_actuales
      from public.activaciones_comerciales_tappad x
     where x.cliente_id=v_cliente and x.suscripcion_id=p_suscripcion_id
       and x.estado='aplicada'
       and x.periodo_fin=v_acceso.vigente_hasta;
    if v_activaciones_actuales=1 and exists (
      select 1 from public.activaciones_comerciales_tappad x
       where x.pago_id=p_pago_id and x.cliente_id=v_cliente
         and x.suscripcion_id=p_suscripcion_id and x.estado='aplicada'
         and x.periodo_fin=v_acceso.vigente_hasta
         and x.periodo_inicio<=transaction_timestamp()
         and x.periodo_fin>transaction_timestamp()
    ) then
      update public.acceso_comercial_tappad
         set estado='suspendido', actualizado_en=transaction_timestamp()
       where cliente_id=v_cliente and suscripcion_id=p_suscripcion_id
         and estado='habilitado';
    end if;
  end if;
  return true;
end;
$function$
;
revoke all on function tappad_internal.conciliar_reversion_pago(bigint,bigint,text,jsonb) from public;
grant execute on function tappad_internal.conciliar_reversion_pago(bigint,bigint,text,jsonb) to tappad_reversion_privada;
