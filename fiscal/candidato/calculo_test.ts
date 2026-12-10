import {calcularRadar,importeAutorizado} from "./calculo.ts";
Deno.test("precios y retenciones",()=>{
 for(const [plan,bruto,neto] of [["mensual",44900,44416],["anual",449000,444162]] as const){
 const r=calcularRadar(plan,{version:"borrador",aprobada:false,retenerISR:true,retenerIVA:false});
 if(r.bruto!==bruto||r.neto!==neto)throw Error("importe");
 let bloqueado=false;try{importeAutorizado(r)}catch{bloqueado=true}if(!bloqueado)throw Error("bloqueo");
 const f=calcularRadar(plan,{version:"borrador",aprobada:false,retenerISR:false,retenerIVA:false});
 if(f.neto!==bruto)throw Error("precio");
 }
});
