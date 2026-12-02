// Politica candidata de inicio de ciclo; PostgreSQL debe recalcularla bajo bloqueo.
// Un pago anticipado se aplica al terminar el periodo anterior, no antes.
// Un pago tardio comienza en su fecha de aprobacion; no concede tiempo impagado.
export function inicioCiclo(fechaPago:string,finAnterior:string|null,ahora:string){
 const pago=Date.parse(fechaPago),now=Date.parse(ahora),fin=finAnterior===null?null:Date.parse(finAnterior);
 if(!Number.isFinite(pago)||!Number.isFinite(now)||(fin!==null&&!Number.isFinite(fin))||pago>now)throw Error("fecha_invalida");
 const inicio=Math.max(pago,fin??pago);
 return {inicio:new Date(inicio).toISOString(),diferido:inicio>now};
}
