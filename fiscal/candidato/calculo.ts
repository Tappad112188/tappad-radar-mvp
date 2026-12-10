// Candidato aislado. No autoriza cobros ni determina la clasificación fiscal.
export type ReglaFiscal = Readonly<{version:string; aprobada:boolean; retenerISR:boolean; retenerIVA:boolean}>;
export function calcularRadar(plan: "mensual"|"anual", regla:ReglaFiscal) {
 if(plan!=="mensual"&&plan!=="anual") throw Error("plan_invalido");
 if(!regla.version || typeof regla.aprobada!=="boolean" || typeof regla.retenerISR!=="boolean" || typeof regla.retenerIVA!=="boolean") throw Error("regla_invalida");
 const bruto=plan==="mensual"?44900:449000;
 const base=Math.round(bruto*100/116);
 const iva=Math.round(base*16/100);
 const isr=regla.retenerISR?Math.round(base*125/10000):0;
 const ivaRet=regla.retenerIVA?Math.round(base*16/150):0;
 if(base+iva!==bruto) throw Error("redondeo");
 return Object.freeze({version:regla.version,plan,base,iva,isr,ivaRet,bruto,neto:bruto-isr-ivaRet,aprobada:regla.aprobada});
}
export function importeAutorizado(c:ReturnType<typeof calcularRadar>){
 if(!c.aprobada) throw Error("regla_fiscal_no_aprobada");
 return c.neto;
}
