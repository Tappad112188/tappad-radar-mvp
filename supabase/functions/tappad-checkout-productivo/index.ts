import {buildCheckout,verifyCheckout} from "./checkout.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2.57.0";
const cors={"Access-Control-Allow-Origin":"https://tappad112188.github.io","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Vary":"Origin"};
const reply=(v:unknown,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{"content-type":"application/json","cache-control":"no-store",...cors}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(!["GET","POST"].includes(req.method))return reply({error:"method_not_allowed"},405);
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
 const {data:cfg,error:legalError}=await db.from("configuracion_legal_tappad").select("aprobado").eq("id",true).single();
 const {data:docs,error:docError}=await db.from("documentos_legales_tappad").select("tipo,version").eq("aprobado",true);
 const tipos=["terminos","privacidad","privacidad_simplificada","politica_comercial"];
 if(legalError||docError||!cfg?.aprobado||docs?.length!==4||!tipos.every(t=>docs.filter(d=>d.tipo===t).length===1)||new Set(docs.map(d=>d.version)).size!==1)return reply({error:"legal_not_released"},409);
 const {data:accepted,error:acceptError}=await db.from("consentimientos_legales_tappad").select("tipo,version").eq("usuario_id",user.id).eq("cliente_id",clientId);
 if(acceptError||!docs.every(d=>accepted?.some(a=>a.tipo===d.tipo&&a.version===d.version)))return reply({error:"legal_acceptance_required"},409);
 const publico=Deno.env.get("TAPPAD_CHECKOUT_PUBLICO")==="SI";
 if(!publico)return reply({error:"checkout_not_released"},409);
 const token=Deno.env.get("MERCADOPAGO_PROD_ACCESS_TOKEN");
 if(!token)return reply({error:"configuration_missing"},503);
 const mp=async(path:string)=>{const r=await fetch("https://api.mercadopago.com"+path,{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(15000)});if(!r.ok)throw new Error("provider_http_"+r.status);return await r.json();};
 const {data:plans,error:pe}=await db.from("planes_tappad").select("id,codigo,precio_mxn,periodicidad,activo").in("id",[1,3]);
 if(pe)return reply({error:"plan_lookup_failed"},500);
 if(req.method==="GET"){
 try {
 const seller=await mp("/users/me");
 if(!seller.id||seller.site_id!=="MLM"||!Array.isArray(seller.tags)||seller.tags.includes("test_user"))return reply({error:"seller_invalid"},502);
 const {data:maps,error:me}=await db.from("mercadopago_planes_tappad").select("plan_id,mercadopago_plan_id").eq("entorno","produccion").in("plan_id",[1,3]);
 if(me||maps?.length!==2||plans?.length!==2)return reply({error:"mapping_invalid"},409);
 const checks=await Promise.all(plans.map(async plan=>{
 const mapping=maps.find(m=>m.plan_id===plan.id);
 if(!mapping||!/^[a-zA-Z0-9_-]+$/.test(mapping.mercadopago_plan_id))throw new Error("mapping_invalid");
 const remote=await mp("/preapproval_plan/"+mapping.mercadopago_plan_id);
 const a=remote.auto_recurring;
 const valid=remote.id===mapping.mercadopago_plan_id&&remote.status==="active"&&String(remote.collector_id)===String(seller.id)&&a?.currency_id==="MXN"&&Number(a.transaction_amount)===Number(plan.precio_mxn)&&a.frequency_type==="months"&&Number(a.frequency)===(plan.id===1?1:12)&&Number(plan.precio_mxn)===(plan.id===1?449:4490);
 return {plan_id:plan.id,verified:valid};
 }));
 return reply({ok:checks.every(c=>c.verified),checks,checkout_enabled:publico,planes_habilitados:plans.filter(p=>publico&&p.activo).map(p=>p.id),pilot_checkout_enabled:false,fecha_cobro_informada:new Date(Date.now()+48*3600000).toISOString(),mode:"remote_read_only_preflight"},checks.every(c=>c.verified)?200:502);
 }catch{return reply({error:"provider_verification_failed"},502);}
 }
 let body:any;try{body=await req.json()}catch{return reply({error:"invalid_json"},400);}
 if(body?.confirm!=="CREAR_CHECKOUT_PRODUCTIVO"||![1,3].includes(body.plan_id))return reply({error:"explicit_confirmation_required"},400);
 const plan=plans?.find(p=>p.id===body.plan_id);
 const pilot=Number(clientId)===4&&user.email?.toLowerCase()==="tappadcons@gmail.com"&&body.plan_id===1;
 if(!plan||!publico||!plan.activo)return reply({error:"checkout_not_released"},409);
 const policy=docs.find(d=>d.tipo==="politica_comercial");
 if(body.consentimiento_recurrente!==true||body.version_politica!==policy?.version||body.importe!==Number(plan.precio_mxn)||body.periodicidad!==plan.periodicidad)return reply({error:"recurring_consent_required"},409);
 const fecha=Date.parse(body.fecha_cobro_informada);
 if(!Number.isFinite(fecha)||fecha<Date.now()+47*3600000||fecha>Date.now()+49*3600000)return reply({error:"invalid_billing_date"},409);
 const {data:consent,error:consentError}=await db.from("consentimientos_recurrentes_tappad").insert({usuario_id:user.id,cliente_id:clientId,plan_id:plan.id,importe:plan.precio_mxn,periodicidad:plan.periodicidad,version_politica:policy.version,fecha_cobro_informada:new Date(fecha).toISOString()}).select("id").single();
 if(consentError||!consent)return reply({error:"consent_record_failed"},503);
 let seller:any;try{seller=await mp("/users/me");if(!seller.id||seller.site_id!=="MLM"||!Array.isArray(seller.tags)||seller.tags.includes("test_user"))throw Error("seller_invalid");
 const {data:m,error:me}=await db.from("mercadopago_planes_tappad").select("mercadopago_plan_id").eq("entorno","produccion").eq("plan_id",plan.id).single();
 if(me||!m||!/^[a-zA-Z0-9_-]+$/.test(m.mercadopago_plan_id))throw Error("mapping_invalid");
 const r=await mp("/preapproval_plan/"+m.mercadopago_plan_id),a=r.auto_recurring;
 if(r.id!==m.mercadopago_plan_id||r.status!=="active"||String(r.collector_id)!==String(seller.id)||a?.currency_id!=="MXN"||Number(a.transaction_amount)!==Number(plan.precio_mxn)||a.frequency_type!=="months"||Number(a.frequency)!==(plan.id===1?1:12))throw Error("plan_invalid");
 }catch{return reply({error:"provider_verification_failed"},502);}
 const {data:attempt,error:re}=await db.rpc("tappad_reservar_checkout_productivo",{p_cliente:clientId,p_plan:plan.id});
 if(re||!attempt)return reply({error:"reservation_failed"},409);
 const expected=buildCheckout(plan,user.email,attempt.referencia);
 Object.assign(expected.auto_recurring,{start_date:new Date(fecha).toISOString()});
 const confirmDate=async(remote:any)=>{const confirmed=Date.parse(remote.next_payment_date);if(!Number.isFinite(confirmed)||confirmed!==fecha)throw Error("billing_date_mismatch");const {error}=await db.from("consentimientos_recurrentes_tappad").update({fecha_cobro_confirmada:new Date(confirmed).toISOString()}).eq("id",consent.id);if(error)throw Error("billing_date_record_failed");};
 if(attempt.estado==="creado"&&attempt.preapproval_id){
 try{const remote=await mp("/preapproval/"+encodeURIComponent(attempt.preapproval_id));const checked=verifyCheckout(remote,expected,String(seller.id));await confirmDate(remote);return reply({ok:true,checkout_url:checked.checkout_url,reused:true});}catch{return reply({error:"existing_checkout_requires_review"},409);}
 }
 const {data:claim,error:cl}=await db.from("mercadopago_intentos_contratacion_tappad").update({estado:"en_proceso",actualizado_en:new Date().toISOString()}).eq("id",attempt.intento_id).eq("estado","preparado").select("id").maybeSingle();
 if(cl||!claim)return reply({error:"attempt_requires_review_or_in_progress"},409);
 try{
 const response=await fetch("https://api.mercadopago.com/preapproval",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json","X-Idempotency-Key":attempt.referencia},body:JSON.stringify(expected),signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error("provider_creation_failed");
 const remote=await response.json();const checked=verifyCheckout(remote,expected,String(seller.id));await confirmDate(remote);
 const {error:finish}=await db.rpc("tappad_finalizar_checkout_productivo",{p_intento:attempt.intento_id,p_preapproval:checked.id});
 if(finish)throw Error("local_link_failed");
 return reply({ok:true,checkout_url:checked.checkout_url,reused:false});
 }catch{await db.from("mercadopago_intentos_contratacion_tappad").update({estado:"requiere_revision",actualizado_en:new Date().toISOString()}).eq("id",attempt.intento_id).eq("estado","en_proceso");return reply({error:"attempt_requires_review"},502);}

});
