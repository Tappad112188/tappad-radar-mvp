create table public.incidencias_operativas_tappad (
 id bigint generated always as identity primary key,
 componente text not null check(componente in ('ComprasMX','SECOP Coahuila','Conciliador Mercado Pago')),
 clave text not null unique,
 tipo text not null check(tipo in ('sin_telemetria','fallido','cancelado','inconcluso')),
 detalle text not null,
 detectado_en timestamptz not null default now()
);
alter table public.incidencias_operativas_tappad enable row level security;
revoke all on public.incidencias_operativas_tappad from public,anon,authenticated;
grant select,insert on public.incidencias_operativas_tappad to service_role;