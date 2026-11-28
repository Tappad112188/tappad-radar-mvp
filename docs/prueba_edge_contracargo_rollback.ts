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
 let verified=false;
 try { await sql.begin(async(tx)=>{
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
 const [base]=await tx`select estado from public.suscripciones_tappad where id=5 for update`;
 if(base.estado!=="pendiente")throw Error("estado");
 const [counts]=await tx`select (select count(*) from public.pagos_tappad)::int as pagos,(select count(*) from public.activaciones_comerciales_tappad)::int as activaciones`;
 if(counts.pagos||counts.activaciones)throw Error("existentes");
 const [r1]=await tx`select tappad_internal.registrar_pago_piloto('99999999999999999999999999999999',transaction_timestamp()) as id`;
 const [r2]=await tx`select tappad_internal.registrar_pago_piloto('99999999999999999999999999999999',transaction_timestamp()) as id`;
 if(String(r1.id)!==String(r2.id))throw Error("duplicado");
 const [a1]=await tx`select tappad_internal.tappad_aplicar_activacion_comercial(4,5,${r1.id}::bigint,transaction_timestamp(),transaction_timestamp()+interval '1 month',jsonb_build_object('verificacion_remota','confirmada','entorno','produccion','seller_id','SIMULACION_ROLLBACK','payment_id','99999999999999999999999999999999','preapproval_id','dbc554730f1141a48cf73881a4e9eb96')) as aplicada`;
 if(a1.aplicada!==true)throw Error("activacion");
 const [a2]=await tx`select tappad_internal.tappad_aplicar_activacion_comercial(4,5,${r1.id}::bigint,transaction_timestamp(),transaction_timestamp()+interval '1 month',jsonb_build_object('verificacion_remota','confirmada','entorno','produccion','seller_id','SIMULACION_ROLLBACK','payment_id','99999999999999999999999999999999','preapproval_id','dbc554730f1141a48cf73881a4e9eb96')) as aplicada`;
 if(a2.aplicada!==false)throw Error("duplicado_activacion");
 const [end]=await tx`select (select count(*) from public.pagos_tappad)::int as pagos,(select count(*) from public.activaciones_comerciales_tappad)::int as activaciones,(select estado from public.acceso_comercial_tappad where cliente_id=4) as acceso`;
 if(end.pagos!==1||end.activaciones!==1||end.acceso!=="habilitado")throw Error("resultado");
 await tx`set local role tappad_reversion_privada`;
 const evidence={origen:"consulta_directa_mercadopago",seller_id:"SIMULACION_ROLLBACK",payment_id:"99999999999999999999999999999999",preapproval_id:"dbc554730f1141a48cf73881a4e9eb96"};
 const [rev]=await tx`select tappad_internal.conciliar_reversion_pago(${r1.id}::bigint,5,'charged_back',${tx.json(evidence)}::jsonb) as aplicada`;
 const [dup]=await tx`select tappad_internal.conciliar_reversion_pago(${r1.id}::bigint,5,'charged_back',${tx.json(evidence)}::jsonb) as aplicada`;
 const [state]=await tx`select (select estado from public.pagos_tappad where id=${r1.id}) as pago,(select estado from public.acceso_comercial_tappad where cliente_id=4) as acceso`;
 if(!rev.aplicada||dup.aplicada||state.pago!=="contracargo"||state.acceso!=="suspendido")throw Error("reversion");
 verified=true;throw Error("ROLLBACK_OBLIGATORIO");
 }); }catch(e){if(!verified||!(e instanceof Error)||e.message!=="ROLLBACK_OBLIGATORIO")throw e;}
 return reply(200,{ok:true,registro:true,activacion:true,duplicados_bloqueados:true,contracargo:true,rollback:true});
 }catch{return reply(502,{ok:false,estado:"validacion_fallida"});}finally{if(sql)await sql.end({timeout:2}).catch(()=>{});}
});