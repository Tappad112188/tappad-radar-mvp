\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create table public.clientes(id bigint primary key);
create table public.suscripciones_tappad(id bigint primary key);
create table public.pagos_tappad(id bigint primary key);
insert into public.clientes values (1),(2);
\ir esquema.sql
\ir acceso.sql
set role tappad_fiscal_backend;
begin;
select set_config('tappad.cliente_id','1',true);
insert into tappad_fiscal.perfiles(cliente_id,tipo,rfc,nombre_fiscal,codigo_postal,regimen,uso_cfdi) values(1,'fisica','AAAA900101AA1','Prueba','25210','626','G03');
do $$ begin
 if (select count(*) from tappad_fiscal.perfiles)<>1 then raise exception 'lectura propia'; end if;
 begin
 insert into tappad_fiscal.perfiles(cliente_id,tipo,rfc,nombre_fiscal,codigo_postal,regimen,uso_cfdi) values(2,'fisica','BBBB900101BB1','Prueba','25210','626','G03');
 raise exception 'escritura ajena permitida';
 exception when insufficient_privilege then null; end;
end $$;
commit;
begin;
select set_config('tappad.cliente_id','2',true);
do $$ begin if exists(select 1 from tappad_fiscal.perfiles) then raise exception 'fuga'; end if; end $$;
rollback;
reset role;
set role authenticated;
do $$ begin
 begin perform 1 from tappad_fiscal.perfiles; raise exception 'acceso directo permitido'; exception when insufficient_privilege then null; end;
end $$;
reset role;
