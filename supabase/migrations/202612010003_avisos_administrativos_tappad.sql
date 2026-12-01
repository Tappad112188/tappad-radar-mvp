create table public.avisos_administrativos_tappad (
 incidencia_id bigint primary key references public.incidencias_operativas_tappad(id),
 reservado_en timestamptz not null default now(),
 enviado_en timestamptz,
 estado text not null default 'reservado' check(estado in ('reservado','enviado','incierto'))
);
alter table public.avisos_administrativos_tappad enable row level security;
revoke all on public.avisos_administrativos_tappad from public,anon,authenticated;
grant select,insert,update on public.avisos_administrativos_tappad to service_role;