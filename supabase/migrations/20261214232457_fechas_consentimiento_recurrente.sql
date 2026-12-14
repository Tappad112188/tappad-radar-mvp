alter table public.consentimientos_recurrentes_tappad add column if not exists fecha_cobro_informada timestamptz, add column if not exists fecha_cobro_confirmada timestamptz;
