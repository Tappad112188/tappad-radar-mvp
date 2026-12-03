-- Fixture sintetico: no representa todas las politicas productivas.
revoke all on function tappad_internal.registrar_pago_comercial(bigint,text,timestamptz,numeric,text) from public;
revoke all on function tappad_internal.tappad_aplicar_activacion_comercial(bigint,bigint,bigint,timestamptz,timestamptz,jsonb) from public;
grant execute on function tappad_internal.registrar_pago_comercial(bigint,text,timestamptz,numeric,text),tappad_internal.tappad_aplicar_activacion_comercial(bigint,bigint,bigint,timestamptz,timestamptz,jsonb) to tappad_activador_privado;
set session authorization tappad_login_edge;
set role tappad_activador_privado;
do $historico$ declare p bigint; t timestamptz:=transaction_timestamp()-interval '1 day'; begin
 if not tappad_internal.avanzar_cursor_conciliacion(0,10) or tappad_internal.avanzar_cursor_conciliacion(0,20) then raise exception 'CAS'; end if;
 p:=tappad_internal.registrar_pago_comercial(10,'1001',t,449,'mensual');
 if p<>tappad_internal.registrar_pago_comercial(10,'1001',t,449,'mensual') then raise exception 'duplicado'; end if;
 if not tappad_internal.tappad_aplicar_activacion_comercial(100,10,p,t,t+interval '1 month','{"verificacion_remota":"confirmada","entorno":"produccion","seller_id":"1","payment_id":"1001","preapproval_id":"mensual"}') then raise exception 'mensual'; end if;
 if tappad_internal.tappad_aplicar_activacion_comercial(100,10,p,t,t+interval '1 month','{"verificacion_remota":"confirmada","entorno":"produccion","seller_id":"1","payment_id":"1001","preapproval_id":"mensual"}') then raise exception 'activacion duplicada'; end if;
 p:=tappad_internal.registrar_pago_comercial(20,'2001',t,4490,'anual');
 if not tappad_internal.tappad_aplicar_activacion_comercial(200,20,p,t,t+interval '1 year','{"verificacion_remota":"confirmada","entorno":"produccion","seller_id":"1","payment_id":"2001","preapproval_id":"anual"}') then raise exception 'anual'; end if;
 p:=tappad_internal.registrar_pago_comercial(10,'1002',t-interval '3 months',449,'mensual');
 if tappad_internal.tappad_aplicar_activacion_comercial(100,10,p,t,t+interval '1 month','{"verificacion_remota":"confirmada","entorno":"produccion","seller_id":"1","payment_id":"1002","preapproval_id":"mensual"}') then raise exception 'historico activado'; end if;
end $historico$;
do $seguridad$ begin
 begin
  update public.pagos_tappad set id=default where referencia_externa='1001';
  raise exception 'actualizacion indebidamente permitida';
 exception when insufficient_privilege then null;
 end;
end $seguridad$;
reset role;
-- El login invoca exclusivamente la funcion acotada.
do $$ declare t timestamptz; begin
 if tappad_internal.registrar_cancelacion_externa(10,'mensual','incorrecta') then raise exception 'referencia'; end if;
 if not tappad_internal.registrar_cancelacion_externa(10,'mensual','12345678-1234-1234-1234-123456789abc') then raise exception 'cancelacion'; end if;
 -- La marca se verifica posteriormente como administrador.
 t:=transaction_timestamp();
 if t is null then raise exception 'marca'; end if;
 if not tappad_internal.registrar_cancelacion_externa(10,'mensual','12345678-1234-1234-1234-123456789abc') then raise exception 'repeticion'; end if;
 if pg_has_role(current_user,'tappad_cancelacion_privada','MEMBER') then raise exception 'membresia indebida'; end if;
 if has_column_privilege(current_user,'public.suscripciones_tappad','fin_periodo','UPDATE') or has_table_privilege(current_user,'public.pagos_tappad','INSERT') then raise exception 'privilegios'; end if;
end $$;
reset role;
reset session authorization;
do $$ begin
 if not exists(select 1 from suscripciones_tappad s join acceso_comercial_tappad a on a.suscripcion_id=s.id where s.id=10 and s.estado='activa' and a.estado='habilitado' and s.fin_periodo=a.vigente_hasta and s.renovacion_cancelada_en is not null) then raise exception 'vigencia'; end if;
end $$;
do $unicidad$ begin
 begin
 insert into public.mercadopago_intentos_contratacion_tappad values(10,'produccion','creado','otra','12345678-1234-1234-1234-123456789abe');
 raise exception 'duplicado permitido';
 exception when unique_violation then null; end;
end $unicidad$;
select 'SQL_FIXTURE_OK' as resultado;
