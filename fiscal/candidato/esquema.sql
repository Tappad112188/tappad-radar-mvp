-- Candidato: ejecutar únicamente en entorno aislado hasta aprobación.
create schema tappad_fiscal;
revoke all on schema tappad_fiscal from public, anon, authenticated;
create table tappad_fiscal.perfiles (
 cliente_id bigint primary key references public.clientes(id),
 tipo text not null check(tipo in ('fisica','moral')),
 rfc text not null check(rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' and length(rfc)=case tipo when 'fisica' then 13 else 12 end),
 nombre_fiscal text not null check(length(trim(nombre_fiscal)) between 1 and 300),
 codigo_postal text not null check(codigo_postal ~ '^[0-9]{5}$'),
 regimen text not null check(regimen ~ '^[0-9]{3}$'),
 uso_cfdi text not null check(uso_cfdi ~ '^[A-Z][0-9]{2}$'),
 verificado_en timestamptz,
 actualizado_en timestamptz not null default now()
);
create table tappad_fiscal.condiciones (
 suscripcion_id bigint primary key references public.suscripciones_tappad(id),
 version_regla text not null,
 subtotal bigint not null check(subtotal>0),
 iva bigint not null check(iva>=0),
 isr_retenido bigint not null check(isr_retenido>=0),
 iva_retenido bigint not null check(iva_retenido between 0 and iva),
 bruto bigint not null check(bruto=subtotal+iva),
 neto bigint not null check(neto=bruto-isr_retenido-iva_retenido and neto>0),
 creado_en timestamptz not null default now()
);
create table tappad_fiscal.cfdi (
 id bigint generated always as identity primary key,
 pago_id bigint not null references public.pagos_tappad(id),
 uuid uuid unique,
 estado text not null default 'pendiente' check(estado in ('pendiente','emitido','cancelado')),
 emitido_en timestamptz,
 check(estado='pendiente' or (uuid is not null and emitido_en is not null))
);
create unique index cfdi_vigente_pago on tappad_fiscal.cfdi(pago_id) where estado in ('pendiente','emitido');
alter table tappad_fiscal.perfiles enable row level security;
alter table tappad_fiscal.condiciones enable row level security;
alter table tappad_fiscal.cfdi enable row level security;
revoke all on all tables in schema tappad_fiscal from public, anon, authenticated;
revoke all on all sequences in schema tappad_fiscal from public, anon, authenticated;
-- Sin permisos de aplicación hasta implementar autorización y reglas aprobadas.
