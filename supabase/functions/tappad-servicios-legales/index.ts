import {createClient} from "npm:@supabase/supabase-js@2.57.0";
const cors={"Access-Control-Allow-Origin":"https://tappad112188.github.io","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Vary":"Origin"};
const reply=(v:unknown,s=200)=>new Response(JSON.stringify(v),{status:s,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
 if(!["GET","POST"].includes(req.method))return reply({error:"method"},405);
 try{
 const url=Deno.env.get("SUPABASE_URL")!,key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const db=createClient(url,key,{auth:{persistSession:false}});
 const token=req.headers.get("Authorization")||"";
 if(!token.startsWith("Bearer "))return reply({error:"unauthorized"},401);
 const {data:{user},error}=await db.auth.getUser(token.slice(7));
 if(error||!user?.email_confirmed_at)return reply({error:"unauthorized"},401);
 const {data:links,error:le}=await db.from("usuarios_clientes_tappad").select("cliente_id").eq("usuario_id",user.id).eq("rol","administrador");
 if(le||links?.length!==1)return reply({error:"buyer_link_required"},403);
 const cliente=links[0].cliente_id;
 const {data:cfg,error:ce}=await db.from("configuracion_legal_tappad").select("aprobado").eq("id",true).single();
 const {data:docs,error:de}=await db.from("documentos_legales_tappad").select("tipo,version,contenido").eq("aprobado",true);
 if(ce||de)throw Error("lookup");
 const tipos=["terminos","privacidad","privacidad_simplificada","politica_comercial"];
 const ready=cfg.aprobado&&docs.length===tipos.length&&tipos.every(t=>docs.filter(d=>d.tipo===t).length===1)&&new Set(docs.map(d=>d.version)).size===1;
 if(req.method==="GET"){
 const {data:requests,error:se}=await db.from("solicitudes_legales_tappad").select("id,tipo,estado,creado_en").eq("usuario_id",user.id).order("id",{ascending:false}).limit(50);
 if(se)throw Error("requests");
 return reply({ok:true,ready,documentos:ready?docs:[],solicitudes:requests});
 }
 const b=await req.json();
 if(b.accion==="solicitud"){
 if(!["facturacion","arco"].includes(b.tipo)||typeof b.detalle!=="string"||!b.detalle.trim()||b.detalle.length>2000)return reply({error:"invalid_request"},400);
 const {data,error}=await db.from("solicitudes_legales_tappad").insert({usuario_id:user.id,tipo:b.tipo,detalle:b.detalle.trim()}).select("id").single();
 if(error)throw Error("insert");return reply({ok:true,folio:data.id});
 }
 if(b.accion==="aceptar"){
 if(!ready||b.acepto!==true||!Array.isArray(b.versiones)||b.versiones.length!==tipos.length||!docs.every(d=>b.versiones.some((v:any)=>v.tipo===d.tipo&&v.version===d.version)))return reply({error:"documents_not_approved_or_changed"},409);
 const {error}=await db.from("consentimientos_legales_tappad").upsert(docs.map(d=>({usuario_id:user.id,cliente_id:cliente,tipo:d.tipo,version:d.version})),{onConflict:"usuario_id,cliente_id,tipo,version",ignoreDuplicates:true});
 if(error)throw Error("consent");return reply({ok:true});
 }
 return reply({error:"invalid_action"},400);
 }catch{return reply({error:"legal_service_unavailable"},503);}
});