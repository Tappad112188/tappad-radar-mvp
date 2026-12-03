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
 const cursor=await sql.begin(async tx=>{await tx`set local role tappad_activador_privado`;const [c]=await tx`select ultimo_id::text,version::text from tappad_internal.cursor_conciliacion where id`;if(!c)throw Error("cursor");return c;});
 let version=BigInt(cursor.version);
 type FilaSuscripcion={id:string;cliente_id:string;plan_id:string;referencia_externa:string;periodicidad:string;precio_mxn:string;idempotency_key:string};
 const candidatos=await seleccionarLote<FilaSuscripcion>(async(desde,limite)=>await sql.begin(async tx=>{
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
 if(accion==="registrar_cancelacion"&&escritura)await sql.begin(async tx=>{await tx`set local transaction read write`;const [c]=await tx`select tappad_internal.registrar_cancelacion_externa(${subId}::bigint,${sid},${intento}) as ok`;if(!c.ok)throw Error("cancelacion");});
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
 if(!escritura)return {ok:true,estado:revisiones.length?"revision_comercial":"consulta_completada",pagos_verificados:ids.size,revisiones:revisiones.length};
 let aplicados=0,existentes=0,pendientes=0,revertidos=0,revisionPendiente=0,historicos=0;
 try{
 for(const r of revisiones){
 if(!["refunded","charged_back"].includes(r.estado)){revisionPendiente++;continue;}
 const result=await sql.begin(async tx=>{
 await tx`set local role tappad_reversion_privada`;
 await tx`set local lock_timeout='5s'`;
 const [identity]=await tx`select session_user as login,current_user as rol`;
 if(identity.login!=="tappad_login_edge"||identity.rol!=="tappad_reversion_privada")throw Error("identity");
 await tx`select pg_catalog.pg_advisory_xact_lock(${clienteId}::bigint)`;
 const [pay]=await tx`select id from public.pagos_tappad where suscripcion_id=${subId} and proveedor_cobro='mercadopago_produccion' and referencia_externa=${r.id}`;
 if(!pay)return "sin_registro";
 const evidence={origen:"consulta_directa_mercadopago",seller_id:seller,payment_id:r.id,preapproval_id:sid};
 const [rev]=await tx`select tappad_internal.conciliar_reversion_pago(${pay.id}::bigint,${subId}::bigint,${r.estado},${tx.json(evidence)}::jsonb) as aplicada`;
 return rev.aplicada?"revertido":"existente";
 });
 if(result==="revertido")revertidos++;else if(result==="sin_registro")revisionPendiente++;
 }
 if((renovable||p.status==="cancelled")&&!revisiones.some(r=>!["refunded","charged_back","rejected","cancelled"].includes(r.estado)))for(const c of candidatos.sort((a,b)=>a.fecha.localeCompare(b.fecha))){
 const result=await sql.begin(async tx=>{
 await tx`set local role tappad_activador_privado`;
 await tx`set local lock_timeout='5s'`;
 const [identity]=await tx`select session_user as login,current_user as rol`;
 if(identity.login!=="tappad_login_edge"||identity.rol!=="tappad_activador_privado")throw Error("identity");
 await tx`select pg_catalog.pg_advisory_xact_lock(${clienteId}::bigint)`;
 const [sub]=await tx`select id,estado from public.suscripciones_tappad where id=${subId} and cliente_id=${clienteId} and plan_id=${planId} and referencia_externa=${sid} for update`;
 if(!sub||!["pendiente","activa","vencida"].includes(sub.estado))throw Error("sub");
 const [access]=await tx`select estado,suscripcion_id,vigente_hasta from public.acceso_comercial_tappad where cliente_id=${clienteId} for update`;
 const [old]=await tx`select p.estado,a.id as activacion from public.pagos_tappad p left join public.activaciones_comerciales_tappad a on a.pago_id=p.id where p.suscripcion_id=${subId} and p.referencia_externa=${c.id} and p.proveedor_cobro='mercadopago_produccion'`;
 if(old?.estado!=="pagado"&&old)throw Error("estado_pago");
 if(old?.activacion)return "existente";
 const [historico]=await tx`select ${c.fecha}::timestamptz+${plan.intervalo}::interval<=transaction_timestamp() as agotado`;
 if(historico.agotado){await tx`select tappad_internal.registrar_pago_comercial(${subId}::bigint,${c.id},${c.fecha}::timestamptz,${plan.monto},${sid})`;return "historico_registrado";}
 const [cycle]=await tx`select ${c.fecha}::timestamptz between transaction_timestamp()-interval '7 days' and transaction_timestamp() as reciente,coalesce(${access?.estado==="prueba"?null:access?.vigente_hasta??null}::timestamptz,${c.fecha}::timestamptz)<=transaction_timestamp() as iniciado`;
 if(!cycle.iniciado)return "pendiente";
 if(access&&access.estado!=="prueba"&&(String(access.suscripcion_id)!==String(subId)||!["habilitado"].includes(access.estado)))throw Error("acceso");
 const [pay]=await tx`select tappad_internal.registrar_pago_comercial(${subId}::bigint,${c.id},${c.fecha}::timestamptz,${plan.monto},${sid}) as id`;
 const calculo=inicioCiclo(c.fecha,access?.estado==="prueba"||!access?.vigente_hasta?null:new Date(access.vigente_hasta).toISOString(),new Date().toISOString());
 if(calculo.diferido)throw Error("ciclo_diferido");
 const inicio=calculo.inicio;
 const [agotado]=await tx`select ${c.fecha}::timestamptz+${plan.intervalo}::interval<=transaction_timestamp() as agotado`;
 if(agotado.agotado)return "historico_registrado";
 const evidence={verificacion_remota:"confirmada",entorno:"produccion",seller_id:seller,payment_id:c.id,preapproval_id:sid,origen:"consulta_directa_mercadopago"};
 const [a]=await tx`select tappad_internal.tappad_aplicar_activacion_comercial(${clienteId}::bigint,${subId}::bigint,${pay.id}::bigint,${inicio}::timestamptz,${inicio}::timestamptz+${plan.intervalo}::interval,${tx.json(evidence)}::jsonb) as aplicada`;
 if(!a.aplicada)throw Error("activacion");
 return "aplicado";
 });
 if(result==="aplicado")aplicados++;else if(result==="existente")existentes++;else if(result==="historico_registrado")historicos++;else pendientes++;
 }

 }finally{}
 return {ok:true,aplicados,existentes,pendientes,revertidos,revisionPendiente,historicos,renovable};
 };
 try{resultados.push(await procesar());}catch{resultados.push({ok:false,estado:"revision"});}
 if(escritura){const avanzado=await sql.begin(async tx=>{await tx`set local role tappad_activador_privado`;const [c]=await tx`select tappad_internal.avanzar_cursor_conciliacion(${version.toString()}::bigint,${subId}::bigint) as ok`;return c.ok;});if(!avanzado)throw Error("cursor_concurrente");version++;}
 }
 return reply(resultados.some(r=>!r.ok)?502:200,{ok:resultados.every(r=>r.ok),modo:"observacion_sin_escrituras",suscripciones:candidatos.length,resultados});
 }finally{await sql.end({timeout:2});}
 }catch{return reply(502,{ok:false,estado:"verificacion_detenida"});}
});