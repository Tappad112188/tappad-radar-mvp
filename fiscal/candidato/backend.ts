// Adaptadores de identidad y almacenamiento exclusivamente del servidor.
type Perfil={tipo:string;rfc:string;nombre_fiscal:string;codigo_postal:string;regimen:string;uso_cfdi:string};
export function validarPerfil(raw:unknown):Perfil {
 if(!raw||typeof raw!=="object"||Array.isArray(raw))throw Error("datos_invalidos");
 const r=raw as Record<string,unknown>;
 const keys=["tipo","rfc","nombre_fiscal","codigo_postal","regimen","uso_cfdi"] as const;
 if(Object.keys(r).length!==keys.length||keys.some(k=>typeof r[k]!=="string"))throw Error("campos_invalidos");
 const p=Object.fromEntries(keys.map(k=>[k,(r[k] as string).trim()])) as Perfil;
 p.rfc=p.rfc.toUpperCase();p.uso_cfdi=p.uso_cfdi.toUpperCase();
 if(!["fisica","moral"].includes(p.tipo)||!new RegExp(p.tipo==="fisica"?"^[A-ZÑ&]{4}[0-9]{6}[A-Z0-9]{3}$":"^[A-ZÑ&]{3}[0-9]{6}[A-Z0-9]{3}$").test(p.rfc)||!p.nombre_fiscal||p.nombre_fiscal.length>300||!/^\d{5}$/.test(p.codigo_postal)||!/^\d{3}$/.test(p.regimen)||!/^[A-Z]\d{2}$/.test(p.uso_cfdi))throw Error("perfil_invalido");
 return p;
}
type Identidad={id:string;emailConfirmado:boolean};
type Dependencias={identificar:(token:string)=>Promise<Identidad|null>; membresias:(id:string)=>Promise<{clienteId:string;rol:string;activo:boolean}[]>; esAdmin:(id:string)=>Promise<boolean>; leer:(clienteId:string)=>Promise<unknown>; guardar:(clienteId:string,p:Perfil)=>Promise<void>};
export async function atenderPerfil(req:Request,d:Dependencias):Promise<Response>{
 const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
 if(!["GET","POST"].includes(req.method))return reply(405,{error:"metodo"});
 try{
 const h=req.headers.get("authorization")??"";if(!h.startsWith("Bearer "))return reply(401,{error:"sesion"});
 const u=await d.identificar(h.slice(7));if(!u?.emailConfirmado)return reply(401,{error:"sesion"});
 if(await d.esAdmin(u.id))return reply(403,{error:"rol"});
 const m=await d.membresias(u.id);if(m.length!==1||m[0].rol!=="administrador"||!m[0].activo||!/^\d+$/.test(m[0].clienteId))return reply(403,{error:"membresia"});
 const id=m[0].clienteId;
 if(req.method==="GET")return reply(200,{perfil:await d.leer(id)});
 const raw=await req.text();if(raw.length>4096)return reply(413,{error:"tamano"});
 let p:Perfil;try{p=validarPerfil(JSON.parse(raw))}catch{return reply(400,{error:"datos_invalidos"});}
 await d.guardar(id,p);return reply(200,{ok:true});
 }catch{return reply(503,{error:"servicio_no_disponible"});}
}
