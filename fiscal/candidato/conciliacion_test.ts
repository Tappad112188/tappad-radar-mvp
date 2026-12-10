import {prepararCondiciones,verificarPago} from "./conciliacion.ts";
Deno.test("conciliacion con importe pactado",()=>{
 const c=prepararCondiciones("mensual",{version:"solo-prueba",aprobada:true,retenerISR:true,retenerIVA:false});
 const p={currency_id:"MXN",transaction_amount:444.16,status:"approved"};
 if(!verificarPago(p,c))throw Error("pago");
 for(const bad of [{...p,transaction_amount:449},{...p,status:"pending"},{...p,transaction_amount_refunded:1},{...p,currency_id:"USD"}]){
 let rejected=false;try{verificarPago(bad,c)}catch{rejected=true}if(!rejected)throw Error("pago incorrecto aceptado");
 }
});
