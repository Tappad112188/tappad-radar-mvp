create role anon; create role authenticated; create role service_role;
create role tappad_activador_privado nologin; create role tappad_backup_reader nologin;
create role tappad_login_edge login noinherit; create role tappad_login_activacion login noinherit;
grant tappad_activador_privado to tappad_login_edge,tappad_login_activacion;
create schema tappad_internal;
grant usage on schema tappad_internal to tappad_activador_privado,tappad_backup_reader;
create table public.planes_tappad(id bigint primary key,periodicidad text,precio_mxn numeric,activo boolean);
create table public.suscripciones_tappad(id bigint primary key,cliente_id bigint,plan_id bigint references planes_tappad,estado text,proveedor_cobro text,referencia_externa text,fin_periodo timestamptz,actualizado_en timestamptz,renovacion_cancelada_en timestamptz);
create table public.pagos_tappad(id bigint generated always as identity primary key,suscripcion_id bigint references suscripciones_tappad,monto_mxn numeric,estado text,proveedor_cobro text,referencia_externa text,fecha_pago timestamptz,unique(proveedor_cobro,referencia_externa));
create table public.activaciones_comerciales_tappad(id bigint generated always as identity primary key,cliente_id bigint,suscripcion_id bigint,pago_id bigint unique,periodo_inicio timestamptz,periodo_fin timestamptz,estado text,evidencia_proveedor jsonb);
create table public.acceso_comercial_tappad(cliente_id bigint primary key,suscripcion_id bigint,estado text,origen text,habilitado_desde timestamptz,vigente_hasta timestamptz,ultima_verificacion timestamptz,actualizado_en timestamptz);
create table public.mercadopago_intentos_contratacion_tappad(suscripcion_id bigint,entorno text,estado text,mercadopago_preapproval_id text,idempotency_key uuid);
alter table planes_tappad enable row level security;
alter table suscripciones_tappad enable row level security;
alter table pagos_tappad enable row level security;
alter table activaciones_comerciales_tappad enable row level security;
alter table acceso_comercial_tappad enable row level security;
alter table mercadopago_intentos_contratacion_tappad enable row level security;
grant select on all tables in schema public to tappad_activador_privado;
grant update(estado,fin_periodo,actualizado_en) on suscripciones_tappad to tappad_activador_privado;
grant insert on pagos_tappad,activaciones_comerciales_tappad,acceso_comercial_tappad to tappad_activador_privado;
grant update on acceso_comercial_tappad to tappad_activador_privado;
grant usage,select on all sequences in schema public to tappad_activador_privado;
create policy plan_select on planes_tappad for select to tappad_activador_privado using(true);
create policy tappad_edge_limite_piloto on planes_tappad as restrictive for all to tappad_activador_privado using(true) with check(true);
create policy sub_select on suscripciones_tappad for select to tappad_activador_privado using(true);
create policy tappad_edge_limite_piloto on suscripciones_tappad as restrictive for all to tappad_activador_privado using(true) with check(true);
create policy sub_update on suscripciones_tappad for update to tappad_activador_privado using(true) with check(estado='activa');
create policy pago_select on pagos_tappad for select to tappad_activador_privado using(true);
create policy tappad_insert_pago_comercial on pagos_tappad for insert to tappad_activador_privado with check(false);
create policy tappad_insert_pago_piloto on pagos_tappad for insert to tappad_activador_privado with check(false);
create policy activacion on activaciones_comerciales_tappad for all to tappad_activador_privado using(true) with check(true);
create policy acceso on acceso_comercial_tappad for all to tappad_activador_privado using(true) with check(true);
create policy intento on mercadopago_intentos_contratacion_tappad for select to tappad_activador_privado using(entorno='produccion' and estado='creado');
insert into planes_tappad values(1,'mensual',449,false),(3,'anual',4490,false);
insert into suscripciones_tappad(id,cliente_id,plan_id,estado,proveedor_cobro,referencia_externa) values(10,100,1,'pendiente','mercadopago_produccion','mensual'),(20,200,3,'pendiente','mercadopago_produccion','anual'),(30,300,1,'pendiente','prueba','test');
insert into mercadopago_intentos_contratacion_tappad values(10,'produccion','creado','mensual','12345678-1234-1234-1234-123456789abc'),(20,'produccion','creado','anual','12345678-1234-1234-1234-123456789abd');

-- Reproducir permisos efectivos productivos: bloqueo sin escritura.
grant update(id) on public.pagos_tappad to tappad_activador_privado;
create policy tappad_activador_lock_pagos on public.pagos_tappad for update to tappad_activador_privado using(true) with check(false);
create policy tappad_edge_limite_piloto on public.pagos_tappad as restrictive for all to tappad_activador_privado using(session_user <> 'tappad_login_edge' or (proveedor_cobro='mercadopago_produccion' and exists(select 1 from public.suscripciones_tappad s where s.id=pagos_tappad.suscripcion_id))) with check(session_user <> 'tappad_login_edge' or (proveedor_cobro='mercadopago_produccion' and exists(select 1 from public.suscripciones_tappad s where s.id=pagos_tappad.suscripcion_id)));

create unique index intento_unico_suscripcion_entorno on public.mercadopago_intentos_contratacion_tappad(suscripcion_id,entorno);
create unique index intento_idempotency_unico on public.mercadopago_intentos_contratacion_tappad(idempotency_key);
create unique index intento_preapproval_unico on public.mercadopago_intentos_contratacion_tappad(mercadopago_preapproval_id);

alter table public.acceso_comercial_tappad add check(estado in ('sin_verificar','habilitado','suspendido','prueba'));
