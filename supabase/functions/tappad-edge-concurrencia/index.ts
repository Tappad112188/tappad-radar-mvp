import postgres from "npm:postgres@3.4.7";
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async(req)=>{
 if(req.method!=="POST")return reply(405,{ok:false});
 const secret=Deno.env.get("TAPPAD_CRON_SECRET");
 if(!secret||secret.length<32)return reply(503,{ok:false});
 const enc=new TextEncoder();
 const a=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(secret)));
 const b=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(req.headers.get("x-tappad-cron-secret")||"")));
 let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
 if(diff)return reply(403,{ok:false});
 const dsn=Deno.env.get("TAPPAD_POSTGRES_DSN");
 if(!dsn)return reply(503,{ok:false,estado:"dsn_ausente"});
 let sql: ReturnType<typeof postgres> | undefined;
 try{
 const u=new URL(dsn);
 if(u.protocol!=="postgresql:"||u.hostname!=="aws-0-us-east-2.pooler.supabase.com"||u.username!=="tappad_login_edge.rgzjrziulhobgjfhwvfw")return reply(503,{ok:false,estado:"dsn_invalido"});
 sql=postgres(dsn,{ssl:"require",prepare:false,max:1,connect_timeout:10,idle_timeout:5});
 const result=await sql.begin(async(tx)=>{
 const [r]=await tx`select current_user as rol,session_user as login, (select not rolsuper and not rolbypassrls from pg_roles where rolname=current_user) as restringido`;
 if(r.rol!=="tappad_login_edge"||r.login!==r.rol||r.restringido!==true)throw Error("identidad");
 const rows=await tx`select id,estado,referencia_externa from public.suscripciones_tappad`;
 if(rows.length!==1||String(rows[0].id)!=="5"||rows[0].referencia_externa!=="dbc554730f1141a48cf73881a4e9eb96")throw Error("alcance");
 const [p]=await tx`select has_table_privilege(current_user,'public.pagos_tappad','INSERT') as escritura`;
 if(p.escritura)throw Error("privilegios");
 await tx`set local role tappad_activador_privado`;
 const [role]=await tx`select current_user as rol,session_user as login,has_column_privilege(current_user,'public.pagos_tappad','suscripcion_id','INSERT') as registro,has_function_privilege(current_user,'tappad_internal.registrar_pago_piloto(text,timestamptz)','EXECUTE') as funcion`;
 if(role.rol!=="tappad_activador_privado"||role.login!=="tappad_login_edge"||!role.registro||!role.funcion)throw Error("rol");
 const [scope]=await tx`select (select count(*) from public.suscripciones_tappad where id<>5)::int as subs,(select count(*) from public.pagos_tappad where suscripcion_id<>5)::int as pagos,(select count(*) from public.activaciones_comerciales_tappad where cliente_id<>4 or suscripcion_id<>5)::int as activaciones,(select count(*) from public.acceso_comercial_tappad where cliente_id<>4)::int as accesos,(select count(*) from public.planes_tappad where id<>1)::int as planes`;
 if(Object.values(scope).some(v=>v!==0))throw Error("rls");
 const [g]=await tx`select pg_try_advisory_xact_lock(20261128,501) as libre`;
 if(g.libre)return {ok:false,estado:"github_no_listo"};
 await tx`select pg_advisory_xact_lock(20261128,502)`;
 await tx`set local lock_timeout='15s'`;
 const start=performance.now();
 const [sub]=await tx`select estado from public.suscripciones_tappad where id=5 for update`;
 if(sub.estado!=="pendiente")throw Error("estado");
 return {ok:true,github_concurrente:true,bloqueo_liberado:true,espera_ms:Math.round(performance.now()-start),modo:"sin_escrituras"};
 });
 return reply(200,result);
 }catch{return reply(502,{ok:false,estado:"validacion_fallida"});}finally{if(sql)await sql.end({timeout:2}).catch(()=>{});}
});