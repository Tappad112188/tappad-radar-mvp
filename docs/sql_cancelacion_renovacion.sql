begin;
alter table public.suscripciones_tappad add column if not exists renovacion_cancelada_en timestamptz;
grant select (renovacion_cancelada_en) on public.suscripciones_tappad to authenticated;
commit;