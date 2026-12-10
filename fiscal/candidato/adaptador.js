// Usar únicamente con la sesión existente del portal y URL del backend fiscal aprobado.
export function crearAdaptadorFiscal(url,obtenerToken){
 async function llamar(method,body){
 const token=await obtenerToken();if(!token)throw Error("sesion");
 const r=await fetch(url,{method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",redirect:"error"});
 if(!r.ok)throw Error("solicitud_fiscal");return await r.json();
 }
 return {leer:async()=>(await llamar("GET")).perfil,guardar:async p=>await llamar("POST",p)};
}
