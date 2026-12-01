alter table public.incidencias_operativas_tappad add column estado_gestion text not null default 'abierta' check(estado_gestion in ('abierta','en_revision','resuelta')), add column recuperado_en timestamptz, add column evidencia_recuperacion bigint references public.ejecuciones_operativas_tappad(id);
create table public.auditoria_administrativa_tappad (
 id bigint generated always as identity primary key,
 incidencia_id bigint not null references public.incidencias_operativas_tappad(id),
 actor uuid references auth.users(id),
 accion text not null,
 motivo text not null check(length(motivo) between 1 and 1000),
 anterior text not null,
 nuevo text not null,
 creado_en timestamptz not null default now()
);
alter table public.auditoria_administrativa_tappad enable row level security;
revoke all on public.auditoria_administrativa_tappad from public,anon,authenticated;
grant select,insert on public.auditoria_administrativa_tappad to service_role;
grant update(estado_gestion,recuperado_en,evidencia_recuperacion) on public.incidencias_operativas_tappad to service_role;
create function public.tappad_gestionar_incidencia(p_id bigint,p_actor uuid,p_estado text,p_motivo text) returns void language plpgsql security invoker set search_path='' as $$
declare previo text;
begin
 if not exists(select 1 from public.administradores_tappad where usuario_id=p_actor and habilitado) then raise exception 'No autorizado'; end if;
 if p_estado not in ('en_revision','resuelta') or p_motivo is null or length(trim(p_motivo)) not between 1 and 1000 then raise exception 'Datos invalidos'; end if;
 select estado_gestion into previo from public.incidencias_operativas_tappad where id=p_id for update;
 if not found or previo='resuelta' or previo=p_estado then raise exception 'Transicion invalida'; end if;
 update public.incidencias_operativas_tappad set estado_gestion=p_estado where id=p_id;
 insert into public.auditoria_administrativa_tappad(incidencia_id,actor,accion,motivo,anterior,nuevo) values(p_id,p_actor,'gestion_manual',trim(p_motivo),previo,p_estado);
end $$;
revoke all on function public.tappad_gestionar_incidencia(bigint,uuid,text,text) from public,anon,authenticated;
grant execute on function public.tappad_gestionar_incidencia(bigint,uuid,text,text) to service_role;
create function public.tappad_detectar_recuperaciones() returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 with candidatos as (
 select i.id,e.id evidencia,e.registrado_en from public.incidencias_operativas_tappad i cross join lateral (
 select id,registrado_en from public.ejecuciones_operativas_tappad e where e.componente=i.componente and e.estado='exitoso' and e.referencia not like 'prueba-tecnica:%' and e.registrado_en>i.detectado_en order by e.registrado_en,id limit 1
 ) e where i.recuperado_en is null
 ), cambios as (
 update public.incidencias_operativas_tappad i set recuperado_en=c.registrado_en,evidencia_recuperacion=c.evidencia from candidatos c where i.id=c.id and i.recuperado_en is null returning i.id,i.estado_gestion
 ) insert into public.auditoria_administrativa_tappad(incidencia_id,accion,motivo,anterior,nuevo) select id,'recuperacion_observada','Ejecucion posterior exitosa; no confirma operaciones comerciales anteriores',estado_gestion,estado_gestion from cambios;
 get diagnostics n=row_count; return n;
end $$;
revoke all on function public.tappad_detectar_recuperaciones() from public,anon,authenticated;
grant execute on function public.tappad_detectar_recuperaciones() to service_role;