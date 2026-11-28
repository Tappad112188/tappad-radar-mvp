begin;
create or replace function tappad_internal.vencer_comerciales() returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if session_user <> 'tappad_login_edge' or current_user <> 'tappad_reversion_privada' then raise exception 'identidad_invalida'; end if;
 with lote as (select id from public.suscripciones_tappad where proveedor_cobro='mercadopago_produccion' and plan_id in (1,3) and estado='activa' and fin_periodo<=transaction_timestamp() order by id limit 100 for update skip locked)
 update public.suscripciones_tappad s set estado='vencida' from lote where s.id=lote.id and s.estado='activa' and s.fin_periodo<=transaction_timestamp();
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function tappad_internal.vencer_comerciales() from public,anon,authenticated,service_role;
grant execute on function tappad_internal.vencer_comerciales() to tappad_reversion_privada;
commit;