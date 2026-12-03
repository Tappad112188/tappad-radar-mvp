import {listarPagos} from "./paginacion.ts";
import {seleccionarLote} from "./lotes.ts";
import {inicioCiclo} from "./ciclos.ts";
import {evaluarCancelacion} from "./cancelaciones.ts";
import {validarContratacion} from "./contratacion.ts";
import {condicionesPlan} from "./planes.ts";
import {consultarConReintentos} from "./reintentos.ts";
// Escrituras piloto bloqueadas salvo habilitacion explicita del servidor.
import postgres from "npm:postgres@3.4.7";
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
 return await consultarConReintentos(path,token);
 };
 const u=await get("/users/me");
 if(String(u.id)!==seller||u.site_id!=="MLM"||(u.tags||[]).includes("test_user"))throw Error("seller");
 const dsn=Deno.env.get("TAPPAD_POSTGRES_DSN");
 if(!dsn)throw Error("dsn");
 const url=new URL(dsn);
 if(url.hostname!=="aws-0-us-east-2.pooler.supabase.com"||url.username!=="tappad_login_edge.rgzjrziulhobgjfhwvfw"||url.protocol!=="postgresql:")throw Error("dsn");
 const sql=postgres(dsn,{ssl:"require",prepare:false,max:1,connect_timeout:10,idle_timeout:5});
 try {
 const escritura=false; // Candidato de observacion: escrituras imposibles hasta nueva revision.
 const cursor={ultimo_id:'0',version:'0'}; // Observacion sin dependencia de migraciones.
 let version=BigInt(cursor.version);
 type FilaSuscripcion={id:string;cliente_id:string;plan_id:string;referencia_externa:string;periodicidad:string;precio_mxn:string;idempotency_key:string};
 const candidatos=await seleccionarLote<FilaSuscripcion>(async(desde,limite)=>await sql.begin(async tx=>{
 await tx`set transaction read only`;
 await tx`set local role tappad_activador_privado`;
 return await tx<FilaSuscripcion[]>`select s.id::text as id,s.cliente_id::text,s.plan_id::text,s.referencia_externa,pl.periodicidad,pl.precio_mxn::text,i.idempotency_key::text from public.suscripciones_tappad s join public.planes_tappad pl on pl.id=s.plan_id join public.mercadopago_intentos_contratacion_tappad i on i.suscripcion_id=s.id and i.mercadopago_preapproval_id=s.referencia_externa where s.proveedor_cobro='mercadopago_produccion' and i.entorno='produccion' and i.estado='creado' and s.id>${desde}::bigint order by s.id limit ${limite}`;
 }),cursor.ultimo_id,10);
 const resultados=[];
 for(const fila of candidatos){
 const subId=String(fila.id),clienteId=String(fila.cliente_id),planId=Number(fila.plan_id),sid=String(fila.referencia_externa),intento=String(fila.idempotency_key);
 const procesar=async()=>{
 const plan=condicionesPlan(planId,fila.periodicidad,fila.precio_mxn);
 if(!/^[a-zA-Z0-9_-]{1,128}$/.test(sid))throw Error("referencia");
 const p=await get("/preapproval/"+sid);
 if(String(p.id)!==sid||String(p.collector_id)!==seller||String(p.external_reference)!==intento)throw Error("identity");
 const accion=evaluarCancelacion(p,{referencia:sid,clave:intento},seller);
 validarContratacion({id:subId,plan_id:String(planId),referencia_externa:sid,proveedor_cobro:"mercadopago_produccion"},[{suscripcion_id:subId,entorno:"produccion",estado:"creado",idempotency_key:intento,mercadopago_preapproval_id:sid}],p,seller);
 if(p.status==="pending")return {ok:true,estado:"esperando_autorizacion"};
 const renovable=p.status==="authorized";
 if(!renovable&&!["cancelled","paused"].includes(p.status))throw Error("estado_suscripcion");
 const t=p.auto_recurring;
 if(!t||t.currency_id!=="MXN"||Number(t.transaction_amount)!==plan.monto||t.frequency!==plan.frecuencia||t.frequency_type!=="months")throw Error("terms");
 const rows=await listarPagos(get,sid);
 const ids=new Set<string>();
 const candidatos:{id:string,fecha:string}[]=[];
 const revisiones:{id:string,estado:string}[]=[];
 for(const row of rows){
 if(!row.payment?.id)continue;
 const id=String(row.payment?.id||"");
 if(!/^\d+$/.test(id)||String(row.preapproval_id)!==sid)throw Error("link");
 const pay=await get("/v1/payments/"+id);
 if(String(pay.id)!==id||String(pay.collector_id)!==seller||pay.live_mode!==true|| (pay.preapproval_id && String(pay.preapproval_id)!==sid))throw Error("payment");
 if(pay.status!=="approved"){revisiones.push({id,estado:String(pay.status)});continue;}
 if(Number(pay.transaction_amount_refunded??0)!==0){revisiones.push({id,estado:"reembolso_parcial_o_total"});continue;}
 if(pay.currency_id!=="MXN"||Number(pay.transaction_amount)!==plan.monto||!Number.isFinite(Date.parse(pay.date_approved))||Date.parse(pay.date_approved)>Date.now())throw Error("payment_terms");
 if(!ids.has(id))candidatos.push({id,fecha:new Date(pay.date_approved).toISOString()});
 ids.add(id);
 }
 return {ok:true,estado:revisiones.length?"revision_comercial":"consulta_completada",pagos_verificados:ids.size,revisiones:revisiones.length};
 };
 try{resultados.push(await procesar());}catch{resultados.push({ok:false,estado:"revision"});}
 }
 return reply(resultados.some(r=>!r.ok)?502:200,{ok:resultados.every(r=>r.ok),modo:"observacion_sin_escrituras",suscripciones:candidatos.length,resultados});
 }finally{await sql.end({timeout:2});}
 }catch{return reply(502,{ok:false,estado:"verificacion_detenida"});}
});