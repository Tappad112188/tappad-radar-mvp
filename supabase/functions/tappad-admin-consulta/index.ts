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
 if(!Object.hasOwn(sections,section))return reply(400,{error:"Seccion no permitida"});
 const offset=Number(url.searchParams.get("offset")||0);
 if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)return reply(400,{error:"Paginacion invalida"});
 const [table,select,order]=sections[section];
 const rows=await read(table,{select,order,limit:"101",offset:String(offset)});
 return reply(200,{ok:true,seccion:section,datos:rows.slice(0,100),siguiente:rows.length>100?offset+100:null});
 }catch{return reply(503,{error:"Consulta administrativa no disponible"});}
});
