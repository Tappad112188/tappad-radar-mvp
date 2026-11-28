// Escrituras piloto bloqueadas salvo habilitacion explicita del servidor.
import postgres from "npm:postgres@3.4.7";
const sid="dbc554730f1141a48cf73881a4e9eb96";
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(req)=>{
 if(req.method!=="POST")return reply(405,{ok:false});
 const secret=Deno.env.get("TAPPAD_CRON_SECRET");
 if(!secret || secret.length<32)return reply(503,{ok:false,estado:"deshabilitado"});
 const supplied=req.headers.get("x-tappad-cron-secret")||"";
 const enc=new TextEncoder();
 const a=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(secret)));
 const b=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(supplied)));
 let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
 if(diff!==0)return reply(403,{ok:false});
 try{
 const token=Deno.env.get("MERCADOPAGO_PROD_ACCESS_TOKEN");
 const seller=Deno.env.get("TAPPAD_MERCADOPAGO_SELLER_ID");
 if(!token||!seller)throw Error("config");
 const get=async(path:string)=>{
 for(let intento=0;intento<3;intento++){
 let r:Response;
 try{r=await fetch("https://api.mercadopago.com"+path,{headers:{Authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(5000)});}
 catch(e){if(intento===2)throw e;await new Promise(resolve=>setTimeout(resolve,500*(intento+1)));continue;}
 if(r.ok)return await r.json();
 if(![429,500,502,503,504].includes(r.status)||intento===2)throw Error("provider");
 const retry=r.headers.get("Retry-After");
 const delay=retry?Number(retry)*1000:500*(intento+1);
 if(!Number.isFinite(delay)||delay>3000)throw Error("provider_retry_later");
 await new Promise(resolve=>setTimeout(resolve,Math.max(0,delay)));
 }
 throw Error("provider");
 };
 const u=await get("/users/me");
 if(String(u.id)!==seller||u.site_id!=="MLM"||(u.tags||[]).includes("test_user"))throw Error("seller");
 const p=await get("/preapproval/"+sid);
 if(String(p.id)!==sid||String(p.collector_id)!==seller||String(p.external_reference)!=="430f8e15-4325-44b6-8e97-f77b121c9127")throw Error("identity");
 if(p.status==="pending")return reply(200,{ok:true,modo:"solo_lectura",estado:"esperando_autorizacion"});
 const renovable=p.status==="authorized";
 if(!renovable&&!["cancelled","paused"].includes(p.status))throw Error("estado_suscripcion");
 const t=p.auto_recurring;
 if(!t||t.currency_id!=="MXN"||Number(t.transaction_amount)!==449||t.frequency!==1||t.frequency_type!=="months")throw Error("terms");
 const rows=await get("/authorized_payments/search?preapproval_id="+sid+"&limit=100&offset=0");
 if(!Array.isArray(rows.results)||rows.results.length>=100||!Number.isInteger(rows.paging?.total)||rows.paging.total!==rows.results.length)throw Error("pagination");
 const ids=new Set<string>();
 const candidatos:{id:string,fecha:string}[]=[];
 const revisiones:{id:string,estado:string}[]=[];
 for(const row of rows.results){
 if(!row.payment?.id)continue;
 const id=String(row.payment?.id||"");
 if(!/^\d+$/.test(id)||String(row.preapproval_id)!==sid)throw Error("link");
 const pay=await get("/v1/payments/"+id);
 if(String(pay.id)!==id||String(pay.collector_id)!==seller||pay.live_mode!==true|| (pay.preapproval_id && String(pay.preapproval_id)!==sid))throw Error("payment");
 if(pay.status!=="approved"){revisiones.push({id,estado:String(pay.status)});continue;}
 if(Number(pay.transaction_amount_refunded??0)!==0){revisiones.push({id,estado:"reembolso_parcial_o_total"});continue;}
 if(pay.currency_id!=="MXN"||Number(pay.transaction_amount)!==449||!Number.isFinite(Date.parse(pay.date_approved))||Date.parse(pay.date_approved)>Date.now())throw Error("payment_terms");
 if(!ids.has(id))candidatos.push({id,fecha:new Date(pay.date_approved).toISOString()});
 ids.add(id);
 }
 if(Deno.env.get("TAPPAD_EDGE_ESCRITURA_PILOTO")!=="SI")return reply(200,{ok:true,modo:"solo_lectura",estado:revisiones.length?"revision_comercial":"consulta_completada",pagos_verificados:ids.size,revisiones:revisiones.length});
 const dsn=Deno.env.get("TAPPAD_POSTGRES_DSN");
 if(!dsn)throw Error("dsn");
 const url=new URL(dsn);
 if(url.hostname!=="aws-0-us-east-2.pooler.supabase.com"||url.username!=="tappad_login_edge.rgzjrziulhobgjfhwvfw"||url.protocol!=="postgresql:")throw Error("dsn");
 const sql=postgres(dsn,{ssl:"require",prepare:false,max:1,connect_timeout:10,idle_timeout:5});
 let aplicados=0,existentes=0,pendientes=0,revertidos=0,revisionPendiente=0;
 try{
 for(const r of revisiones){
 if(!["refunded","charged_back"].includes(r.estado)){revisionPendiente++;continue;}
 const result=await sql.begin(async tx=>{
 await tx`set local role tappad_reversion_privada`;
 await tx`set local lock_timeout='5s'`;
 const [identity]=await tx`select session_user as login,current_user as rol`;
 if(identity.login!=="tappad_login_edge"||identity.rol!=="tappad_reversion_privada")throw Error("identity");
 const [pay]=await tx`select id from public.pagos_tappad where suscripcion_id=5 and proveedor_cobro='mercadopago_produccion' and referencia_externa=${r.id}`;
 if(!pay)return "sin_registro";
 const evidence={origen:"consulta_directa_mercadopago",seller_id:seller,payment_id:r.id,preapproval_id:sid};
 const [rev]=await tx`select tappad_internal.conciliar_reversion_pago(${pay.id}::bigint,5,${r.estado},${tx.json(evidence)}::jsonb) as aplicada`;
 return rev.aplicada?"revertido":"existente";
 });
 if(result==="revertido")revertidos++;else if(result==="sin_registro")revisionPendiente++;
 }
 if(renovable&&!revisiones.some(r=>!["refunded","charged_back","rejected","cancelled"].includes(r.estado)))for(const c of candidatos.sort((a,b)=>a.fecha.localeCompare(b.fecha))){
 const result=await sql.begin(async tx=>{
 await tx`set local role tappad_activador_privado`;
 await tx`set local lock_timeout='5s'`;
 const [identity]=await tx`select session_user as login,current_user as rol`;
 if(identity.login!=="tappad_login_edge"||identity.rol!=="tappad_activador_privado")throw Error("identity");
 const [sub]=await tx`select id,estado from public.suscripciones_tappad where id=5 and cliente_id=4 and plan_id=1 and referencia_externa=${sid} for update`;
 if(!sub||!["pendiente","activa","vencida"].includes(sub.estado))throw Error("sub");
 const [access]=await tx`select estado,suscripcion_id,vigente_hasta from public.acceso_comercial_tappad where cliente_id=4 for update`;
 const [old]=await tx`select p.estado,a.id as activacion from public.pagos_tappad p left join public.activaciones_comerciales_tappad a on a.pago_id=p.id where p.suscripcion_id=5 and p.referencia_externa=${c.id} and p.proveedor_cobro='mercadopago_produccion'`;
 if(old?.estado!=="pagado"&&old)throw Error("estado_pago");
 if(old?.activacion)return "existente";
 const [cycle]=await tx`select ${c.fecha}::timestamptz between transaction_timestamp()-interval '7 days' and transaction_timestamp() as reciente,coalesce(${access?.estado==="prueba"?null:access?.vigente_hasta??null}::timestamptz,${c.fecha}::timestamptz)<=transaction_timestamp() as iniciado`;
 if(!cycle.reciente||!cycle.iniciado)return "pendiente";
 if(access&&access.estado!=="prueba"&&(String(access.suscripcion_id)!=="5"||access.estado!=="habilitado"))throw Error("acceso");
 const [pay]=await tx`select tappad_internal.registrar_pago_piloto(${c.id},${c.fecha}::timestamptz) as id`;
 const inicio=access?.estado==="prueba"?c.fecha:access?.vigente_hasta??c.fecha;
 const evidence={verificacion_remota:"confirmada",entorno:"produccion",seller_id:seller,payment_id:c.id,preapproval_id:sid,origen:"consulta_directa_mercadopago"};
 const [a]=await tx`select tappad_internal.tappad_aplicar_activacion_comercial(4,5,${pay.id}::bigint,${inicio}::timestamptz,${inicio}::timestamptz+interval '1 month',${tx.json(evidence)}::jsonb) as aplicada`;
 if(!a.aplicada)throw Error("activacion");
 return "aplicado";
 });
 if(result==="aplicado")aplicados++;else if(result==="existente")existentes++;else pendientes++;
 }
 await sql.begin(async tx=>{
 await tx`set local role tappad_reversion_privada`;
 await tx`set local lock_timeout='5s'`;
 await tx`select tappad_internal.vencer_piloto()`;
 });
 }finally{await sql.end({timeout:2});}
 return reply(200,{ok:true,modo:"piloto",aplicados,existentes,pendientes,revertidos,revisionPendiente,renovable});
 }catch{return reply(502,{ok:false,estado:"verificacion_detenida"});}
});