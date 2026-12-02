import {evaluarCancelacion} from "./cancelaciones.ts";
const local={referencia:"sub1",clave:"ref1"},remote={id:"sub1",collector_id:"123",external_reference:"ref1"};
for(const [status,expected] of [["cancelled","registrar_cancelacion"],["authorized","conciliar"],["paused","esperar"],["pending","esperar"]])Deno.test(status,()=>{if(evaluarCancelacion({...remote,status},local,"123")!==expected)throw Error("estado");});
for(const patch of [{id:"otra"},{collector_id:"456"},{external_reference:"otra"},{status:"unknown"}])Deno.test("rechazo "+JSON.stringify(patch),()=>{let ok=false;try{evaluarCancelacion({...remote,status:"cancelled",...patch},local,"123")}catch{ok=true}if(!ok)throw Error("identidad");});
