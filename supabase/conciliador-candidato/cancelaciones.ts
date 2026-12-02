// Candidato: solo consulta remota; nunca solicita cancelaciones ni cambia vigencia.
export function evaluarCancelacion(remote:any,local:{referencia:string;clave:string},seller:string){
 if(!seller||!local.referencia||!local.clave||String(remote?.id)!==local.referencia||String(remote?.collector_id)!==seller||remote?.external_reference!==local.clave)throw Error("identidad_remota");
 switch(remote.status){
 case "cancelled":return "registrar_cancelacion";
 case "authorized":return "conciliar";
 case "paused":case "pending":return "esperar";
 default:throw Error("estado_remoto_desconocido");
 }
}
