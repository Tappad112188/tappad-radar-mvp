import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.57.0";
const cors={"Access-Control-Allow-Origin":"https://tappad112188.github.io","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Vary":"Origin"};
const reply=(v:unknown,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{"content-type":"application/json","cache-control":"no-store",...cors}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(!["POST"].includes(req.method))return reply({error:"method_not_allowed"},405);
 const url=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!anon||!service)return reply({error:"configuration_missing"},503);
 const bearer=req.headers.get("authorization")||"";
 if(!bearer.startsWith("Bearer "))return reply({error:"unauthorized"},401);
 const auth=createClient(url,anon,{global:{headers:{Authorization:bearer}}});
 const {data:{user},error:ue}=await auth.auth.getUser();
 if(ue||!user||!user.email_confirmed_at)return reply({error:"verified_buyer_required"},401);
 const db=createClient(url,service);
 const {data:admin,error:ae}=await db.from("administradores_tappad").select("usuario_id").eq("usuario_id",user.id).eq("habilitado",true).maybeSingle();
 if(ae)return reply({error:"admin_check_failed"},500);
 if(admin)return reply({error:"admin_cannot_purchase"},403);
 const {data:links,error:le}=await db.from("usuarios_clientes_tappad").select("cliente_id").eq("usuario_id",user.id).eq("rol","administrador");
 if(le||links?.length!==1)return reply({error:"buyer_link_required"},403);
 const clientId=links[0].cliente_id;
 const {data:client,error:ce}=await db.from("clientes").select("correo,activo").eq("id",clientId).maybeSingle();
 if(ce||!client?.activo||String(client.correo).toLowerCase()!==user.email.toLowerCase())return reply({error:"buyer_client_mismatch"},403);

 if(Deno.env.get("TAPPAD_CANCELACION_PUBLICA")!=="SI")return reply({error:"cancellation_not_released"},409);
 let body:any;try{body=await req.json()}catch{return reply({error:"invalid_json"},400);}
 if(body?.confirm!=="CANCELAR_RENOVACION"||!Number.isSafeInteger(body.suscripcion_id)||body.suscripcion_id<1)return reply({error:"confirmation_required"},400);
 const {data:sub,error:se}=await db.from("suscripciones_tappad").select("id,cliente_id,referencia_externa,fin_periodo,renovacion_cancelada_en").eq("id",body.suscripcion_id).eq("cliente_id",clientId).eq("proveedor_cobro","mercadopago_produccion").maybeSingle();
 if(se||!sub||!/^[a-zA-Z0-9_-]{1,128}$/.test(sub.referencia_externa||""))return reply({error:"subscription_not_found"},404);
 const {data:attempt,error:te}=await db.from("mercadopago_intentos_contratacion_tappad").select("idempotency_key").eq("suscripcion_id",sub.id).eq("entorno","produccion").eq("estado","creado").eq("mercadopago_preapproval_id",sub.referencia_externa).maybeSingle();
 if(te||!attempt)return reply({error:"subscription_link_invalid"},409);
 const token=Deno.env.get("MERCADOPAGO_PROD_ACCESS_TOKEN"),seller=Deno.env.get("TAPPAD_MERCADOPAGO_SELLER_ID");
 if(!token||!seller)return reply({error:"configuration_missing"},503);
 const path="/preapproval/"+encodeURIComponent(sub.referencia_externa);
 const mp=async(path:string,method="GET",body?:unknown)=>{const r=await fetch("https://api.mercadopago.com"+path,{method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error("provider");return await r.json()};
 const valid=(r:any)=>String(r.id)===sub.referencia_externa&&String(r.collector_id)===seller&&r.external_reference===attempt.idempotency_key;
 try{
 const u=await mp("/users/me");if(String(u.id)!==seller||u.site_id!=="MLM"||(u.tags||[]).includes("test_user"))throw Error("seller");
 const before=await mp(path);if(!valid(before))throw Error("identity");
 if(before.status!=="cancelled"){if(!["authorized","paused","pending"].includes(before.status))throw Error("status");try{await mp(path,"PUT",{status:"cancelled"})}catch{/* verify independently even after uncertain response */}}
 const after=await mp(path);if(!valid(after)||after.status!=="cancelled")throw Error("not_confirmed");
 const {error}=await db.from("suscripciones_tappad").update({renovacion_cancelada_en:sub.renovacion_cancelada_en||new Date().toISOString()}).eq("id",sub.id).eq("cliente_id",clientId).eq("referencia_externa",sub.referencia_externa);
 if(error)throw Error("local_update");
 return reply({ok:true,renovacion_cancelada:true,vigente_hasta:sub.fin_periodo});
 }catch{return reply({error:"cancellation_unconfirmed_retry"},502);}
});
