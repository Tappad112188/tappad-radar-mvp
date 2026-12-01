const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"GET, OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:cors});
const sections:Record<string,[string,string,string]> = {
 clientes:["clientes","id,empresa,correo,activo,fecha_registro,estado","id.desc"],
 suscripciones:["suscripciones_tappad","id,cliente_id,plan_id,estado,fin_periodo,proveedor_cobro","id.desc"],
 pagos:["pagos_tappad","id,suscripcion_id,monto_mxn,estado,proveedor_cobro,fecha_pago","id.desc"],
 licitaciones:["licitaciones","id,numero_procedimiento,nombre_procedimiento,fuente,estatus,fecha_publicacion,fecha_apertura","id.desc"],
 alertas:["notificaciones_enviadas","id,cliente_id,licitacion_id,estado,intentos,enviado_en,actualizado_en","id.desc"],
 accesos:["acceso_comercial_tappad","cliente_id,suscripcion_id,estado,vigente_hasta","cliente_id.desc"]
};
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(req.method!=="GET")return reply(405,{error:"Metodo no permitido"});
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
 if(section==="identidad")return reply(200,{ok:true,administrador:true});
 if(section==="resumen"){
 const count=async(table:string,filters:Record<string,string>={})=>{
 const r=await fetch(base+"/rest/v1/"+table+"?"+new URLSearchParams({select:"id",...filters}),{method:"HEAD",headers:{...headers,Prefer:"count=exact"}});
 const n=r.headers.get("content-range")?.split("/").pop();
 if(!r.ok||!n||!/^\d+$/.test(n))throw Error("Conteo fallido");
 return Number(n);
 };
 const [clientes,activos,comprasmx,secop,alertas,pagosProduccion,suscripcionesProduccion]=await Promise.all([
 count("clientes"),count("clientes",{activo:"eq.true"}),count("licitaciones",{fuente:"eq.ComprasMX"}),count("licitaciones",{fuente:"eq.SECOP Coahuila"}),count("notificaciones_enviadas",{estado:"eq.enviado"}),count("pagos_tappad",{estado:"eq.pagado",proveedor_cobro:"eq.mercadopago_produccion"}),count("suscripciones_tappad",{proveedor_cobro:"eq.mercadopago_produccion"})]);
 return reply(200,{ok:true,resumen:{clientes,activos,comprasmx,secop,alertas,pagosProduccion,suscripcionesProduccion},consultado_en:new Date().toISOString()});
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
 const rows=await read(table,params);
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
