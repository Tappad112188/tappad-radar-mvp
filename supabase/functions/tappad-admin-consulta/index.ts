const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:cors});
const sections:Record<string,[string,string,string]> = {
 auditoria_legal:["auditoria_solicitudes_legales_tappad","id,solicitud_id,actor,anterior,nuevo,motivo,creado_en","id.desc"],
 documentos_legales:["documentos_legales_tappad","tipo,version,aprobado,creado_en","creado_en.desc,tipo.asc"],
 aceptaciones_legales:["consentimientos_legales_tappad","id,cliente_id,tipo,version,aceptado_en","id.desc"],
 consentimientos_recurrentes:["consentimientos_recurrentes_tappad","id,cliente_id,plan_id,importe,periodicidad,version_politica,aceptado_en","id.desc"],
 solicitudes_legales:["solicitudes_legales_tappad","id,usuario_id,tipo,detalle,estado,creado_en","id.desc"],
 avisos_renovacion:["avisos_renovacion_tappad","id,suscripcion_id,fecha_cobro,estado,enviado_en","id.desc"],
 cancelaciones:["suscripciones_tappad","id,cliente_id,plan_id,renovacion_cancelada_en,fin_periodo","id.desc"],
 clientes:["clientes","id,empresa,correo,activo,fecha_registro,estado","id.desc"],
 suscripciones:["suscripciones_tappad","id,cliente_id,plan_id,estado,inicio,fin_periodo,renovacion_cancelada_en,proveedor_cobro","id.desc"],
 pagos:["pagos_tappad","id,suscripcion_id,monto_mxn,estado,proveedor_cobro,fecha_pago","id.desc"],
 licitaciones:["licitaciones","id,numero_procedimiento,nombre_procedimiento,fuente,estatus,fecha_publicacion,fecha_apertura","id.desc"],
 alertas:["notificaciones_enviadas","id,cliente_id,licitacion_id,estado,intentos,enviado_en,actualizado_en","id.desc"],
 ciclos:["ciclos_facturacion_tappad","id,suscripcion_id,proximo_cobro_observado,estado,fuente,observado_en","id.desc"],
 activaciones:["activaciones_comerciales_tappad","id,cliente_id,suscripcion_id,pago_id,periodo_inicio,periodo_fin,estado","id.desc"],
 incidencias:["incidencias_operativas_tappad","id,componente,tipo,detalle,detectado_en,estado_gestion,recuperado_en,evidencia_recuperacion","id.desc"],
 auditoria:["auditoria_administrativa_tappad","id,incidencia_id,actor,accion,motivo,anterior,nuevo,creado_en","id.desc"],
 avisos_admin:["avisos_administrativos_tappad","incidencia_id,estado,reservado_en,enviado_en","incidencia_id.desc"],
 ejecuciones:["ejecuciones_operativas_tappad","id,componente,referencia,estado,registrado_en","id.desc"],
 accesos:["acceso_comercial_tappad","cliente_id,suscripcion_id,estado,vigente_hasta","cliente_id.desc"]
};
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="GET"&&req.method!=="POST")return reply(405,{error:"Metodo no permitido"});
 const token=req.headers.get("Authorization");
 if(!token||!/^Bearer [^ ]+$/.test(token))return reply(401,{error:"Sesion requerida"});
 try{
 const base=Deno.env.get("SUPABASE_URL"),pub=Deno.env.get("SUPABASE_ANON_KEY"),secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!base||!pub||!secret)return reply(503,{error:"Servicio no configurado"});
 const user=await fetch(base+"/auth/v1/user",{headers:{apikey:pub,Authorization:token}});
 if(!user.ok)return reply(401,{error:"Sesion invalida"});
 const identity=await user.json();
 if(!/^[0-9a-f-]{36}$/i.test(identity.id||""))return reply(401,{error:"Sesion invalida"});
 const headers={apikey:secret,Authorization:"Bearer "+secret};
 const read=async(table:string,params:Record<string,string>)=>{
 const r=await fetch(base+"/rest/v1/"+table+"?"+new URLSearchParams(params),{headers});
 if(!r.ok)throw Error("Consulta fallida");
 return await r.json();
 };
 const admins=await read("administradores_tappad",{select:"usuario_id",usuario_id:"eq."+identity.id,habilitado:"eq.true",limit:"2"});
 if(admins.length!==1)return reply(403,{error:"Acceso administrativo denegado"});
 const url=new URL(req.url),section=url.searchParams.get("seccion")||"identidad";
 if(req.method==="POST"){
 if(section==="gestionar_solicitud"){
 const b=await req.json();
 if(!Number.isSafeInteger(b.id)||b.id<1||!["en_revision","atendida"].includes(b.estado)||typeof b.motivo!=="string"||!b.motivo.trim()||b.motivo.length>1000)return reply(400,{error:"Datos invalidos"});
 const r=await fetch(base+"/rest/v1/rpc/tappad_gestionar_solicitud_legal",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({p_id:b.id,p_actor:identity.id,p_estado:b.estado,p_motivo:b.motivo})});
 if(!r.ok)return reply(409,{error:"Transicion no aplicada"});
 return reply(200,{ok:true});
 }
 if(section!=="gestionar_incidencia")return reply(405,{error:"Accion no permitida"});
 const b=await req.json();
 if(!Number.isSafeInteger(b.id)||b.id<=0||!["en_revision","resuelta"].includes(b.estado)||typeof b.motivo!=="string"||!b.motivo.trim()||b.motivo.length>1000)return reply(400,{error:"Datos invalidos"});
 const r=await fetch(base+"/rest/v1/rpc/tappad_gestionar_incidencia",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({p_id:b.id,p_actor:identity.id,p_estado:b.estado,p_motivo:b.motivo})});
 if(!r.ok)return reply(409,{error:"No se pudo aplicar la transicion"});
 return reply(200,{ok:true});
 }
 if(section==="identidad")return reply(200,{ok:true,administrador:true});
 const count=async(table:string,filters:Record<string,string>={})=>{
 const r=await fetch(base+"/rest/v1/"+table+"?"+new URLSearchParams({select:"id",...filters}),{method:"HEAD",headers:{...headers,Prefer:"count=exact"}});
 const n=r.headers.get("content-range")?.split("/").pop();
 if(!r.ok||!n||!/^\d+$/.test(n))throw Error("Conteo fallido");
 return Number(n);
 };
 if(section==="resumen"){
 const [clientes,activos,comprasmx,secop,alertas,pagosProduccion,suscripcionesProduccion]=await Promise.all([
 count("clientes"),count("clientes",{activo:"eq.true"}),count("licitaciones",{fuente:"eq.ComprasMX"}),count("licitaciones",{fuente:"eq.SECOP Coahuila"}),count("notificaciones_enviadas",{estado:"eq.enviado"}),count("pagos_tappad",{estado:"eq.pagado",proveedor_cobro:"eq.mercadopago_produccion"}),count("suscripciones_tappad",{proveedor_cobro:"eq.mercadopago_produccion"})]);
 return reply(200,{ok:true,resumen:{clientes,activos,comprasmx,secop,alertas,pagosProduccion,suscripcionesProduccion},consultado_en:new Date().toISOString()});
 }
 if(section==="monitoreo"){
 const now=Date.now();
 const componentes=await Promise.all(["ComprasMX","SECOP Coahuila","Conciliador Mercado Pago","Renovaciones"].map(async componente=>{
 const filter={componente:"eq."+componente,referencia:"not.like.prueba-tecnica:*",select:"referencia,estado,registrado_en",order:"registrado_en.desc,id.desc",limit:"1"};
 const [last,success]=await Promise.all([read("ejecuciones_operativas_tappad",filter),read("ejecuciones_operativas_tappad",{...filter,estado:"eq.exitoso"})]);
 const ultimo=last[0]??null,exito=success[0]??null;
 return {componente,ultimo,exito,estado:!ultimo?"sin_telemetria":ultimo.estado==="fallido"||ultimo.estado==="cancelado"?"incidencia":ultimo.estado==="iniciado"?"en_proceso":now-Date.parse(ultimo.registrado_en)>(componente==="Conciliador Mercado Pago"?45*60000:componente==="Renovaciones"?26*3600000:15*3600000)?"desactualizado":"registro_reciente"};
 }));
 return reply(200,{ok:true,componentes,consultado_en:new Date(now).toISOString()});
 }
 if(section==="operacion"){
 const now=new Date().toISOString();
 const fuentes=await Promise.all(["ComprasMX","SECOP Coahuila"].map(async fuente=>{
 const filters={fuente:"eq."+fuente,or:"(estatus.ilike.vigente,estatus.ilike.en aclaraciones)"};
 const [total,abiertas,sinApertura]=await Promise.all([count("licitaciones",{fuente:filters.fuente}),count("licitaciones",{...filters,fecha_apertura:"gt."+now}),count("licitaciones",{...filters,fecha_apertura:"is.null"})]);
 return {fuente,total,abiertas,sinApertura};
 }));
 const [total,enviadas,procesando,otras]=await Promise.all([count("notificaciones_enviadas"),count("notificaciones_enviadas",{estado:"eq.enviado"}),count("notificaciones_enviadas",{estado:"eq.procesando"}),count("notificaciones_enviadas",{or:"(estado.not.in.(enviado,procesando),estado.is.null)"})]);
 return reply(200,{ok:true,fuentes,alertas:{total,enviadas,procesando,otras},consultado_en:now});
 }
 if(section==="finanzas"){
 const all=async(table:string,params:Record<string,string>)=>{
 const result:any[]=[];for(let offset=0;offset<100000;offset+=500){const batch=await read(table,{...params,order:"id.asc",limit:"500",offset:String(offset)});result.push(...batch);if(batch.length<500)return result;}throw Error("Limite de consulta");
 };
 const now=new Date(),parts=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Monterrey",year:"numeric",month:"2-digit"}).formatToParts(now);
 const y=Number(parts.find(x=>x.type==="year")?.value),m=Number(parts.find(x=>x.type==="month")?.value);
 const start=new Date(Date.UTC(y,m-1,1,6)).toISOString(),end=new Date(Date.UTC(y,m,1,6)).toISOString();
 const prod="eq.mercadopago_produccion";
 const [payments,subs]=await Promise.all([
 all("pagos_tappad",{select:"id,monto_mxn,estado,fecha_pago",proveedor_cobro:prod,estado:"eq.pagado",fecha_pago:"gte."+start,and:"(fecha_pago.lt."+end+")"}),
 all("suscripciones_tappad",{select:"id,plan_id,estado,fin_periodo,renovacion_cancelada_en",proveedor_cobro:prod})]);
 const cents=payments.reduce((sum,p)=>sum+Math.round(Number(p.monto_mxn)*100),0);
 const horizon=now.getTime()+30*86400000;
 const upcoming=subs.filter(s=>s.fin_periodo&&Date.parse(s.fin_periodo)>now.getTime()&&Date.parse(s.fin_periodo)<=horizon);
 return reply(200,{ok:true,resumen:{cobrosMes:cents/100,pagosMes:payments.length,suscripciones:subs.length,mensuales:subs.filter(s=>s.plan_id===1).length,anuales:subs.filter(s=>s.plan_id===3).length,finPeriodo30:upcoming.length,cancelaciones:subs.filter(s=>s.renovacion_cancelada_en).length},consultado_en:now.toISOString()});
 }
 if(section==="cliente_detalle"){
 const id=url.searchParams.get("id")||"";
 if(!/^[1-9][0-9]{0,14}$/.test(id))return reply(400,{error:"Cliente invalido"});
 const filter="eq."+id;
 const cliente=await read("clientes",{select:"id,empresa,rfc,correo,nombre_contacto,telefono,ciudad,estado,activo,fecha_registro,palabras_clave",id:filter,limit:"1"});
 if(!cliente.length)return reply(404,{error:"Cliente no encontrado"});
 const [giros,cobertura,suscripciones,acceso,girosClasicos]=await Promise.all([
 read("clientes_giros_preferencias_tappad",{select:"origen,clave,descripcion,activo",cliente_id:filter,order:"id.asc",limit:"1000"}),
 read("clientes_ubicaciones",{select:"estado,municipio",cliente_id:filter,order:"id.asc",limit:"1000"}),
 read("suscripciones_tappad",{select:"id,plan_id,estado,fin_periodo,proveedor_cobro",cliente_id:filter,order:"id.desc",limit:"1000"}),
 read("acceso_comercial_tappad",{select:"estado,origen,vigente_hasta",cliente_id:filter,limit:"1000"}),
 read("clientes_giros",{select:"giro_id",cliente_id:filter,limit:"1000"})]);
 const catalogo=girosClasicos.length?await read("giros_comerciales",{select:"id,nombre,activo",id:"in.("+girosClasicos.map((x:any)=>x.giro_id).join(",")+")",limit:"1000"}):[];
 const plans=await read("planes_tappad",{select:"id,nombre",limit:"1000"});for(const s of suscripciones)s.plan_id=plans.find((p:any)=>p.id===s.plan_id)?.nombre??s.plan_id;
 return reply(200,{ok:true,cliente:cliente[0],giros,cobertura,suscripciones,acceso,girosClasicos:catalogo});
 }
 if(!Object.hasOwn(sections,section))return reply(400,{error:"Seccion no permitida"});
 const offset=Number(url.searchParams.get("offset")||0);
 if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)return reply(400,{error:"Paginacion invalida"});
 const [table,select,order]=sections[section];
 const params:Record<string,string>={select,order,limit:"101",offset:String(offset)};
 if(section==="clientes"){
 params.select="id,empresa,rfc,correo,nombre_contacto,telefono,ciudad,estado,activo,fecha_registro";
 const q=(url.searchParams.get("q")||"").trim();
 if(q.length>100||/[^\p{L}\p{N} @._+&'-]/u.test(q))return reply(400,{error:"Busqueda invalida"});
 if(q){const pattern="*"+q.replace(/_/g,"\\\\_")+"*";params.or="(empresa.ilike."+pattern+",rfc.ilike."+pattern+",correo.ilike."+pattern+")";}
 const active=url.searchParams.get("activo")||"todos";
 if(!["todos","true","false"].includes(active))return reply(400,{error:"Filtro invalido"});
 if(active!=="todos")params.activo="eq."+active;
 }
 if(section==="suscripciones"||section==="pagos"){
 const mode=url.searchParams.get("ambiente")||"produccion";
 if(!["produccion","prueba","todos"].includes(mode))return reply(400,{error:"Ambiente invalido"});
 if(mode!=="todos")params.proveedor_cobro="eq.mercadopago_"+mode;
 }
 if(["ciclos","activaciones"].includes(section)){
 const mode=url.searchParams.get("ambiente")||"produccion";
 if(!["produccion","prueba","todos"].includes(mode))return reply(400,{error:"Ambiente invalido"});
 params.select+=",suscripciones_tappad!inner(proveedor_cobro)";
 if(mode!=="todos")params["suscripciones_tappad.proveedor_cobro"]="eq.mercadopago_"+mode;
 }
 if(section==="licitaciones"){
 const fuente=url.searchParams.get("fuente")||"todos",plazo=url.searchParams.get("plazo")||"todos";
 if(!["todos","ComprasMX","SECOP Coahuila"].includes(fuente)||!["todos","abierto","sin_fecha"].includes(plazo))return reply(400,{error:"Filtro invalido"});
 if(fuente!=="todos")params.fuente="eq."+fuente;
 if(plazo!=="todos"){params.or="(estatus.ilike.vigente,estatus.ilike.en aclaraciones)";params.fecha_apertura=plazo==="abierto"?"gt."+new Date().toISOString():"is.null";}
 params.select+=",fecha_junta_aclaraciones,fecha_fallo_programado,validacion_calendario";
 }
 if(section==="alertas"){
 const estado=url.searchParams.get("estado")||"todos",cliente=url.searchParams.get("cliente")||"";
 if(!["todos","enviado","procesando","otras"].includes(estado)|| (cliente&&!/^[1-9][0-9]{0,14}$/.test(cliente)))return reply(400,{error:"Filtro invalido"});
 if(estado==="otras")params.or="(estado.not.in.(enviado,procesando),estado.is.null)";
 else if(estado!=="todos")params.estado="eq."+estado;
 if(cliente)params.cliente_id="eq."+cliente;
 }
 if(section==="cancelaciones"){params.proveedor_cobro="eq.mercadopago_produccion";params.renovacion_cancelada_en="not.is.null";}
 if(section==="ejecuciones")params.referencia="not.like.prueba-tecnica:*";
 const rows=await read(table,params);
 if(["ciclos","activaciones"].includes(section))for(const r of rows){r.proveedor_cobro=r.suscripciones_tappad?.proveedor_cobro??null;delete r.suscripciones_tappad;}
 if(section==="suscripciones"){const plans=await read("planes_tappad",{select:"id,nombre",limit:"1000"});for(const r of rows)r.plan_id=plans.find((p:any)=>p.id===r.plan_id)?.nombre??r.plan_id;}
 
 if(section==="alertas"){
 const ids=[...new Set(rows.slice(0,100).map((r:any)=>r.licitacion_id).filter(Boolean))];
 if(ids.length){const refs=await read("licitaciones",{select:"id,numero_procedimiento,fuente",id:"in.("+ids.join(",")+")",limit:"100"});for(const r of rows){const ref=refs.find((x:any)=>x.id===r.licitacion_id);r.fuente=ref?.fuente??null;r.numero_procedimiento=ref?.numero_procedimiento??null;}}
 }
 if(section==="clientes"){
 const ids=rows.slice(0,100).map((r:{id:number})=>r.id);
 if(ids.length){
 const filter="in.("+ids.join(",")+")";
 const [access,subs]=await Promise.all([read("acceso_comercial_tappad",{select:"cliente_id,estado,vigente_hasta",cliente_id:filter,limit:"1000"}),read("suscripciones_tappad",{select:"cliente_id,estado,fin_periodo,proveedor_cobro",cliente_id:filter,order:"id.desc",limit:"1000"})]);
 for(const r of rows){const a=access.find((x:any)=>x.cliente_id===r.id);const s=subs.find((x:any)=>x.cliente_id===r.id&&x.proveedor_cobro==="mercadopago_produccion");r.acceso_comercial=a?.estado??"sin registro";r.vigente_hasta=a?.vigente_hasta??null;r.suscripcion_productiva=s?.estado??"sin registro";}
 }
 }
 return reply(200,{ok:true,seccion:section,datos:rows.slice(0,100),siguiente:rows.length>100?offset+100:null});
 }catch{return reply(503,{error:"Consulta administrativa no disponible"});}
});
