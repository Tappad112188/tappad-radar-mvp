import {consultarConReintentos} from "./reintentos.ts";
function assert(v:unknown){if(!v)throw Error("assert");}
Deno.test("503 y 429 recuperan sin duplicar consultas exitosas",async()=>{
 let n=0;const waits:number[]=[];
 const request=async()=>{n++;return n===1?new Response("",{status:503}):n===2?new Response("",{status:429,headers:{"Retry-After":"1"}}):Response.json({ok:true});};
 const r=await consultarConReintentos("/users/me","simulado",request,async ms=>{waits.push(ms);});
 assert(r.ok&&n===3&&waits.join(",")==="500,1000");
});
Deno.test("401 no se reintenta",async()=>{let n=0;let failed=false;try{await consultarConReintentos("/users/me","simulado",async()=>{n++;return new Response("",{status:401});},async()=>{});}catch{failed=true;}assert(failed&&n===1);});
Deno.test("fallo de red recuperable y agotamiento",async()=>{let n=0;const r=await consultarConReintentos("/users/me","simulado",async()=>{if(++n===1)throw Error("red");return Response.json({ok:true});},async()=>{});assert(r.ok&&n===2);n=0;let failed=false;try{await consultarConReintentos("/users/me","simulado",async()=>{n++;throw Error("red");},async()=>{});}catch{failed=true;}assert(failed&&n===3);});
