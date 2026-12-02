import {validarContratacion} from "./contratacion.ts";
const key="12345678-1234-1234-1234-123456789abc";
const s={id:"8",plan_id:"1",referencia_externa:"sub",proveedor_cobro:"mercadopago_produccion"};
const i={suscripcion_id:"8",entorno:"produccion",estado:"creado",idempotency_key:key,mercadopago_preapproval_id:"sub"};
const r={id:"sub",collector_id:123,external_reference:key,auto_recurring:{currency_id:"MXN",transaction_amount:449,frequency:1,frequency_type:"months"}};
Deno.test("mensual",()=>{if(validarContratacion(s,[i],r,"123").amount!==449)throw Error("plan");});
Deno.test("anual",()=>{if(validarContratacion({...s,plan_id:"3"},[i],{...r,auto_recurring:{...r.auto_recurring,transaction_amount:4490,frequency:12}},"123").amount!==4490)throw Error("plan");});
const cases:[string,()=>unknown][]=[
["duplicado",()=>validarContratacion(s,[i,i],r,"123")],
["sin intento",()=>validarContratacion(s,[],r,"123")],
["prueba",()=>validarContratacion(s,[{...i,entorno:"prueba"}],r,"123")],
["otra suscripcion",()=>validarContratacion(s,[{...i,suscripcion_id:"9"}],r,"123")],
["otro vendedor",()=>validarContratacion(s,[i],r,"456")],
["otra referencia",()=>validarContratacion(s,[i],{...r,external_reference:"otra"},"123")],
["importe",()=>validarContratacion(s,[i],{...r,auto_recurring:{...r.auto_recurring,transaction_amount:1}},"123")],
["moneda",()=>validarContratacion(s,[i],{...r,auto_recurring:{...r.auto_recurring,currency_id:"USD"}},"123")],
["frecuencia",()=>validarContratacion(s,[i],{...r,auto_recurring:{...r.auto_recurring,frequency:12}},"123")]];
for(const [name,fn] of cases)Deno.test(name,()=>{try{fn()}catch{return}throw Error("debio rechazar");});
