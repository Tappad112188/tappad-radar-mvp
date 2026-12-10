import {calcularRadar,importeAutorizado,type ReglaFiscal} from "./calculo.ts";
export type Condiciones = Readonly<{plan:"mensual"|"anual";version:string;importeCentavos:number;frecuencia:number}>;
export function prepararCondiciones(plan:"mensual"|"anual",regla:ReglaFiscal):Condiciones {
 const c=calcularRadar(plan,regla);
 return Object.freeze({plan,version:c.version,importeCentavos:importeAutorizado(c),frecuencia:plan==="mensual"?1:12});
}
export function verificarPago(p:{currency_id:string;transaction_amount:number;status:string;transaction_amount_refunded?:number},c:Condiciones){
 if(p.currency_id!=="MXN"||p.status!=="approved"||!Number.isFinite(p.transaction_amount)||Math.abs(p.transaction_amount*100-c.importeCentavos)>0.000001||(p.transaction_amount_refunded??0)!==0)throw Error("pago_no_conciliable");
 return true;
}
