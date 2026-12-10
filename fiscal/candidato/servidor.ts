import {atenderPerfil} from "./backend.ts";
import {createClient} from "npm:@supabase/supabase-js@2.57.0";
import postgres from "npm:postgres@3.4.7";
export function crearServidorFiscal(config:{url:string;anon:string;service:string;dsn:string}){
 const db=createClient(config.url,config.service,{auth:{persistSession:false,autoRefreshToken:false}});
 const sql=postgres(config.dsn,{ssl:"require",prepare:false,max:2,connect_timeout:10});
 const origen="https://tappad112188.github.io";
 return async(req:Request)=>{
 const cors={"Access-Control-Allow-Origin":origen,"Access-Control-Allow-Headers":"authorization,content-type,apikey,x-client-info","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Vary":"Origin"};
 if(req.headers.get("origin")&&req.headers.get("origin")!==origen)return new Response(null,{status:403});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 const result=await atenderPerfil(req,{
 identificar:async token=>{const auth=createClient(config.url,config.anon,{auth:{persistSession:false,autoRefreshToken:false}});const {data,error}=await auth.auth.getUser(token);return error||!data.user?null:{id:data.user.id,emailConfirmado:!!data.user.email_confirmed_at};},
 esAdmin:async id=>{const {data,error}=await db.from("administradores_tappad").select("usuario_id").eq("usuario_id",id).eq("habilitado",true).maybeSingle();if(error)throw error;return !!data;},
 membresias:async id=>{const {data,error}=await db.from("usuarios_clientes_tappad").select("cliente_id,rol,clientes!inner(activo)").eq("usuario_id",id);if(error)throw error;return (data??[]).map((r:any)=>({clienteId:String(r.cliente_id),rol:r.rol,activo:r.clientes?.activo===true}));},
 leer:async id=>await sql.begin(async tx=>{await tx`set local role tappad_fiscal_backend`;await tx`select set_config('tappad.cliente_id',${id},true)`;const [p]=await tx`select tipo,rfc,nombre_fiscal,codigo_postal,regimen,uso_cfdi,verificado_en from tappad_fiscal.perfiles where cliente_id=${id}::bigint`;return p??null;}),
 guardar:async(id,p)=>{await sql.begin(async tx=>{await tx`set local role tappad_fiscal_backend`;await tx`select set_config('tappad.cliente_id',${id},true)`;await tx`insert into tappad_fiscal.perfiles(cliente_id,tipo,rfc,nombre_fiscal,codigo_postal,regimen,uso_cfdi) values(${id}::bigint,${p.tipo},${p.rfc},${p.nombre_fiscal},${p.codigo_postal},${p.regimen},${p.uso_cfdi}) on conflict(cliente_id) do update set tipo=excluded.tipo,rfc=excluded.rfc,nombre_fiscal=excluded.nombre_fiscal,codigo_postal=excluded.codigo_postal,regimen=excluded.regimen,uso_cfdi=excluded.uso_cfdi`;});}
 });
 const headers=new Headers(result.headers);for(const [k,v] of Object.entries(cors))headers.set(k,v);
 return new Response(result.body,{status:result.status,headers});
 };
}
