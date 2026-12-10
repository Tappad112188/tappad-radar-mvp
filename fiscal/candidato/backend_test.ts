import {atenderPerfil} from "./backend.ts";
Deno.test("identidad y aislamiento",async()=>{
 let destino="";
 const d={identificar:async(t:string)=>t==="a"?{id:"a",emailConfirmado:true}:null,membresias:async()=>[{clienteId:"1",rol:"administrador",activo:true}],esAdmin:async()=>false,leer:async(id:string)=>({id}),guardar:async(id:string)=>{destino=id}};
 const p={tipo:"fisica",rfc:"AAAA900101AA1",nombre_fiscal:"Prueba",codigo_postal:"25210",regimen:"626",uso_cfdi:"G03"};
 const req=(body:unknown,token="a")=>new Request("https://example.test",{method:"POST",headers:{authorization:"Bearer "+token},body:JSON.stringify(body)});
 if((await atenderPerfil(req(p),d)).status!==200||destino!=="1")throw Error("propio");
 if((await atenderPerfil(req({...p,cliente_id:2}),d)).status!==400)throw Error("inyeccion");
 if((await atenderPerfil(req(p,"b"),d)).status!==401)throw Error("sesion");
 if((await atenderPerfil(req(p),{...d,esAdmin:async()=>true})).status!==403)throw Error("admin");
});
