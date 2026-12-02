// Validacion estricta antes de conciliar. IDs bigint se transportan como texto.
type Local={id:string;plan_id:string;referencia_externa:string;proveedor_cobro:string};
type Intento={suscripcion_id:string;entorno:string;estado:string;idempotency_key:string;mercadopago_preapproval_id:string};
export function validarContratacion(s:Local,intentos:Intento[],remote:any,seller:string){
 const plan=s.plan_id==="1"?{amount:449,frequency:1}:s.plan_id==="3"?{amount:4490,frequency:12}:null;
 if(!plan||!/^\d+$/.test(s.id)||!s.referencia_externa||s.proveedor_cobro!=="mercadopago_produccion"||!/^\d+$/.test(seller))throw Error("contratacion_local");
 if(intentos.length!==1)throw Error("intento_no_unico");
 const i=intentos[0];
 if(i.suscripcion_id!==s.id||i.entorno!=="produccion"||i.estado!=="creado"||i.mercadopago_preapproval_id!==s.referencia_externa||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(i.idempotency_key))throw Error("intento_invalido");
 if(remote?.id!==s.referencia_externa||String(remote?.collector_id)!==seller||remote?.external_reference!==i.idempotency_key)throw Error("identidad_remota");
 const a=remote.auto_recurring;
 if(!a||a.currency_id!=="MXN"||a.transaction_amount!==plan.amount||a.frequency!==plan.frequency||a.frequency_type!=="months")throw Error("condiciones_remotas");
 return plan;
}
