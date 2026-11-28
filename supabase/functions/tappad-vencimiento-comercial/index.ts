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
 await tx`set local role tappad_reversion_privada`;
 await tx`set local lock_timeout='5s'`;
 const [r]=await tx`select tappad_internal.vencer_comerciales() as vencidas`;
 return {ok:true,vencidas:r.vencidas,modo:"vencimiento_independiente"};
 });
 return reply(200,result);
 }catch{return reply(502,{ok:false,estado:"validacion_fallida"});}finally{if(sql)await sql.end({timeout:2}).catch(()=>{});}
});