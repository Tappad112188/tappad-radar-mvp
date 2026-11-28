begin;
create or replace function public.tappad_registrar_cliente(p_empresa text,p_giros text) returns bigint language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); correo_verificado text; cid bigint;
begin
 if u is null then raise exception 'sesion_requerida'; end if;
 select lower(btrim(email)) into correo_verificado from auth.users where id=u and email_confirmed_at is not null and deleted_at is null;
 if correo_verificado is null then raise exception 'correo_no_verificado'; end if;
 if p_empresa is null or char_length(btrim(p_empresa)) not between 1 and 200 or p_giros is null or char_length(btrim(p_giros)) not between 3 and 300 then raise exception 'datos_invalidos'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(u::text,0));
 select cliente_id into cid from public.usuarios_clientes_tappad where usuario_id=u;
 if found then return cid; end if;
 if exists(select 1 from public.clientes where lower(btrim(correo))=correo_verificado) then raise exception 'registro_no_disponible'; end if;
 insert into public.clientes(empresa,correo,palabras_clave,activo) values(btrim(p_empresa),correo_verificado,btrim(p_giros),false) returning id into cid;
 insert into public.usuarios_clientes_tappad(usuario_id,cliente_id,rol) values(u,cid,'administrador');
 insert into public.clientes_giros_preferencias_tappad(cliente_id,origen,descripcion) values(cid,'MANUAL',btrim(p_giros));
 return cid;
exception when unique_violation then raise exception 'registro_no_disponible';
end $$;
revoke all on function public.tappad_registrar_cliente(text,text) from public,anon,authenticated,service_role;
-- Mantener cerrada el alta publica hasta la liberacion comercial.
commit;