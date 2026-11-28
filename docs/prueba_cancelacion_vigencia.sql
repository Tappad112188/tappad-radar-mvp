begin;
grant execute on function public.tappad_registrar_cliente(text,text) to authenticated;
insert into auth.users(id,email,email_confirmed_at) values('f0000000-0000-4000-8000-000000000011','tappad-ci-m@example.invalid',now()),('f0000000-0000-4000-8000-000000000012','tappad-ci-y@example.invalid',now());
set local role authenticated;
select set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000011',true);
select set_config('tappad.test.m',public.tappad_registrar_cliente('CI mensual','limpieza')::text,true);
select set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000012',true);
select set_config('tappad.test.y',public.tappad_registrar_cliente('CI anual','mobiliario')::text,true);
reset role;
update public.planes_tappad set activo=true where id in(1,3);
do $$
declare cid bigint; pl bigint; sub bigint; pay bigint; ref text; pid text; amt numeric; fin timestamptz; t timestamptz:=transaction_timestamp(); reserva jsonb;
begin
for pl in select unnest(array[1,3]::bigint[]) loop
 cid:=current_setting(case when pl=1 then 'tappad.test.m' else 'tappad.test.y' end)::bigint;
 if exists(select 1 from public.acceso_comercial_tappad where cliente_id=cid) then raise exception 'acceso antes de pago'; end if;
 reserva:=public.tappad_reservar_checkout_productivo(cid,pl);
 sub:=(reserva->>'suscripcion_id')::bigint;
 ref:=case when pl=1 then 'ci-monthly-rollback' else 'ci-annual-rollback' end;
 pid:=case when pl=1 then '99999999999999999999999999999991' else '99999999999999999999999999999992' end;
 update public.mercadopago_intentos_contratacion_tappad set estado='en_proceso' where id=(reserva->>'intento_id')::bigint and estado='preparado';
 if not found then raise exception 'claim fallido'; end if;
 perform public.tappad_finalizar_checkout_productivo((reserva->>'intento_id')::bigint,ref);
 if exists(select 1 from public.acceso_comercial_tappad where cliente_id=cid) then raise exception 'acceso tras reserva'; end if;
 amt:=case when pl=1 then 449 else 4490 end;
 fin:=t+case when pl=1 then interval '1 month' else interval '1 year' end;
 insert into public.pagos_tappad(suscripcion_id,monto_mxn,estado,proveedor_cobro,referencia_externa,fecha_pago) values(sub,amt,'pagado','mercadopago_produccion',pid,t) returning id into pay;
 if not tappad_internal.tappad_aplicar_activacion_comercial(cid,sub,pay,t,fin,jsonb_build_object('verificacion_remota','confirmada','entorno','produccion','seller_id','CI','payment_id',pid,'preapproval_id',ref)) then raise exception 'activacion fallida'; end if;
 if not exists(select 1 from public.acceso_comercial_tappad where cliente_id=cid and suscripcion_id=sub and estado='habilitado' and vigente_hasta=fin) then raise exception 'acceso no habilitado'; end if;
update public.suscripciones_tappad set renovacion_cancelada_en=t where id=sub;
 if not exists(select 1 from public.suscripciones_tappad where id=sub and estado='activa' and fin_periodo=fin and renovacion_cancelada_en=t) or not exists(select 1 from public.acceso_comercial_tappad where cliente_id=cid and estado='habilitado' and vigente_hasta=fin) then raise exception 'cancelacion altero vigencia'; end if;
end loop;
end $$;
rollback;
select true as cancelacion_conserva_vigencia_mensual_anual;