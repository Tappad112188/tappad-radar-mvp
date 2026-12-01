create table public.configuracion_legal_tappad (
 id boolean primary key default true check(id),
 titular text, rfc text, domicilio text,
 aprobado boolean not null default false,
 check(not aprobado or (nullif(trim(titular),'') is not null and nullif(trim(rfc),'') is not null and nullif(trim(domicilio),'') is not null))
);
insert into public.configuracion_legal_tappad(id) values(true);
create table public.documentos_legales_tappad (
 tipo text not null check(tipo in ('terminos','privacidad','politica_comercial')),
 version text not null, contenido text not null, aprobado boolean not null default false,
 creado_en timestamptz not null default now(), primary key(tipo,version)
);
create unique index documentos_legales_vigentes on public.documentos_legales_tappad(tipo) where aprobado;
create table public.consentimientos_legales_tappad (
 id bigint generated always as identity primary key,
 usuario_id uuid not null references auth.users(id),
 cliente_id bigint not null references public.clientes(id),
 tipo text not null, version text not null,
 aceptado_en timestamptz not null default now(),
 foreign key(tipo,version) references public.documentos_legales_tappad(tipo,version),
 unique(usuario_id,cliente_id,tipo,version)
);
create table public.consentimientos_recurrentes_tappad (
 id bigint generated always as identity primary key,
 usuario_id uuid not null references auth.users(id),
 cliente_id bigint not null references public.clientes(id),
 plan_id bigint not null references public.planes_tappad(id),
 importe numeric not null check(importe>0), periodicidad text not null,
 version_politica text not null, aceptado_en timestamptz not null default now()
);
create table public.solicitudes_legales_tappad (
 id bigint generated always as identity primary key,
 usuario_id uuid not null references auth.users(id),
 tipo text not null check(tipo in ('facturacion','arco')),
 detalle text not null check(length(detalle) between 1 and 2000),
 estado text not null default 'recibida' check(estado in ('recibida','en_revision','atendida')),
 creado_en timestamptz not null default now()
);
create table public.avisos_renovacion_tappad (
 id bigint generated always as identity primary key,
 suscripcion_id bigint not null references public.suscripciones_tappad(id),
 fecha_cobro timestamptz not null, estado text not null default 'pendiente' check(estado in ('pendiente','reservado','enviado','incierto')),
 enviado_en timestamptz, unique(suscripcion_id,fecha_cobro)
);
alter table public.configuracion_legal_tappad enable row level security;
alter table public.documentos_legales_tappad enable row level security;
alter table public.consentimientos_legales_tappad enable row level security;
alter table public.consentimientos_recurrentes_tappad enable row level security;
alter table public.solicitudes_legales_tappad enable row level security;
alter table public.avisos_renovacion_tappad enable row level security;
revoke all on public.configuracion_legal_tappad,public.documentos_legales_tappad,public.consentimientos_legales_tappad,public.consentimientos_recurrentes_tappad,public.solicitudes_legales_tappad,public.avisos_renovacion_tappad from public,anon,authenticated;
grant select on public.configuracion_legal_tappad,public.documentos_legales_tappad to service_role;
grant select,insert on public.consentimientos_legales_tappad,public.consentimientos_recurrentes_tappad,public.solicitudes_legales_tappad to service_role;
grant select,insert,update on public.avisos_renovacion_tappad to service_role;
create function public.tappad_bloqueo_legal_checkout() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.entorno='produccion' and not exists(select 1 from public.configuracion_legal_tappad where id and aprobado) then raise exception 'contratacion_legal_no_habilitada'; end if;
 return new;
end $$;
revoke all on function public.tappad_bloqueo_legal_checkout() from public,anon,authenticated;
create trigger tappad_bloqueo_legal_checkout before insert or update of estado on public.mercadopago_intentos_contratacion_tappad for each row when (new.estado in ('preparado','en_proceso')) execute function public.tappad_bloqueo_legal_checkout();