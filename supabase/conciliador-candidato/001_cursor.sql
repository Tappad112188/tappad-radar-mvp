-- Candidato: aplicar primero en PostgreSQL aislado.
create table tappad_internal.cursor_conciliacion (
 id boolean primary key default true check(id),
 ultimo_id bigint not null default 0 check(ultimo_id>=0),
 version bigint not null default 0 check(version>=0),
 actualizado_en timestamptz not null default now()
);
insert into tappad_internal.cursor_conciliacion(id) values(true);
alter table tappad_internal.cursor_conciliacion enable row level security;
revoke all on tappad_internal.cursor_conciliacion from public,anon,authenticated,service_role;
grant select on tappad_internal.cursor_conciliacion to tappad_activador_privado,tappad_backup_reader;
grant update(ultimo_id,version,actualizado_en) on tappad_internal.cursor_conciliacion to tappad_activador_privado;
create policy cursor_lectura on tappad_internal.cursor_conciliacion for select to tappad_activador_privado using(session_user='tappad_login_edge');
create policy cursor_respaldo on tappad_internal.cursor_conciliacion for select to tappad_backup_reader using(true);
create policy cursor_actualizacion on tappad_internal.cursor_conciliacion for update to tappad_activador_privado using(session_user='tappad_login_edge') with check(session_user='tappad_login_edge');
create function tappad_internal.avanzar_cursor_conciliacion(p_version bigint,p_ultimo bigint) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if session_user<>'tappad_login_edge' or current_user<>'tappad_activador_privado' or p_ultimo is null or p_ultimo<0 or p_version is null then raise exception 'cursor_no_autorizado'; end if;
 update tappad_internal.cursor_conciliacion set ultimo_id=p_ultimo,version=version+1,actualizado_en=transaction_timestamp() where id and version=p_version;
 return found;
end $$;
revoke all on function tappad_internal.avanzar_cursor_conciliacion(bigint,bigint) from public,anon,authenticated,service_role;
grant execute on function tappad_internal.avanzar_cursor_conciliacion(bigint,bigint) to tappad_activador_privado;
