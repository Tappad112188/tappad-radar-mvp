CREATE OR REPLACE FUNCTION tappad_monitor_privado.registrar_respuestas()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
insert into public.ejecuciones_operativas_tappad(componente,referencia,estado)
select 'Conciliador Mercado Pago','cron:http:'||s.request_id,case when r.status_code=200 and not coalesce(r.timed_out,false) and (case when pg_catalog.pg_input_is_valid(r.content,'jsonb') then r.content::jsonb->>'ok' else null end)='true' then 'exitoso' else 'fallido' end
from tappad_monitor_privado.solicitudes_cron s left join net._http_response r on r.id=s.request_id
where not s.procesado and (r.id is not null or s.creado_en<now()-interval '10 minutes') on conflict do nothing;
update tappad_monitor_privado.solicitudes_cron s set procesado=true where not procesado and exists(select 1 from public.ejecuciones_operativas_tappad e where e.componente='Conciliador Mercado Pago' and e.referencia='cron:http:'||s.request_id);
delete from tappad_monitor_privado.solicitudes_cron where procesado and creado_en<now()-interval '7 days';
end $function$
;
