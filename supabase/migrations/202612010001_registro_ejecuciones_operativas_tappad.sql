create table public.ejecuciones_operativas_tappad (
 id bigint generated always as identity primary key,
 componente text not null check(componente in ('ComprasMX','SECOP Coahuila','Conciliador Mercado Pago')),
 referencia text not null check(length(referencia) between 1 and 150),
 estado text not null check(estado in ('iniciado','exitoso','fallido','cancelado')),
 registrado_en timestamptz not null default now(),
 unique(componente,referencia,estado)
);
alter table public.ejecuciones_operativas_tappad enable row level security;
revoke all on public.ejecuciones_operativas_tappad from public,anon,authenticated;
grant select,insert on public.ejecuciones_operativas_tappad to service_role;
create index ejecuciones_operativas_componente_fecha on public.ejecuciones_operativas_tappad(componente,registrado_en desc);