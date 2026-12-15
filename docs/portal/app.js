import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.0";
import {crearServicioGiros} from "./servicio_giros_cliente.js";
const el=id=>document.getElementById(id);
const show=id=>{for(const name of ["setup","auth","reset","panel"])el(name).hidden=name!==id};
const status=s=>{el("status").textContent=s||""};
const item=(container,text)=>{const d=document.createElement("div");d.className="item";d.textContent=text;container.append(d)};
let config;
try {config=await import("./config.js")} catch {show("setup");status("El portal no está configurado.");}
if(config){
 const {SUPABASE_URL:url,SUPABASE_PUBLISHABLE_KEY:key}=config;
 if(!url?.startsWith("https://")||!key||key.includes("REEMPLAZAR")){show("setup");status("Configuración pública incompleta.");}
 else {
  const db=createClient(url,key);
  let giros=null, generacion=0;
  let recuperando=new URLSearchParams(location.hash.slice(1)).get("type")==="recovery";
  const botones=[...document.querySelectorAll("[data-plan]")];
  const bloquear=()=>botones.forEach(b=>b.disabled=true);
  let legalDocs=[];
  async function cargarLegal(){
   const g=generacion;
   el("legal").hidden=true;legalDocs=[];el("legal-agree").checked=false;
   const {data,error}=await db.functions.invoke("tappad-servicios-legales",{method:"GET"});
   if(g!==generacion)return;
   el("legal").hidden=false;el("legal-docs").replaceChildren();el("legal-history").replaceChildren();
   el("legal-accept").hidden=true;
   if(error||!data?.ok){el("legal-status").textContent="Servicio legal no disponible.";return}
   el("legal-status").textContent=data.ready?"Documentos vigentes":"Contratación pendiente de aprobación legal.";
   legalDocs=data.documentos||[];
   for(const doc of legalDocs){const d=document.createElement("details"),s=document.createElement("summary"),p=document.createElement("p");s.textContent=doc.tipo+" · "+doc.version;p.textContent=doc.contenido;p.style.whiteSpace="pre-wrap";d.append(s,p);el("legal-docs").append(d)}
   el("legal-accept").hidden=!data.ready;
   for(const r of data.solicitudes||[])item(el("legal-history"),"Folio "+r.id+" · "+r.tipo+" · "+r.estado);
  }
  el("legal-accept").onsubmit=e=>{e.preventDefault();operar(async()=>{const {data,error}=await db.functions.invoke("tappad-servicios-legales",{body:{accion:"aceptar",acepto:el("legal-agree").checked,versiones:legalDocs.map(({tipo,version})=>({tipo,version}))}});if(error||!data?.ok)throw Error("legal");await cargarLegal();await disponibilidad()})};
  el("legal-request").onsubmit=e=>{e.preventDefault();const b=e.submitter;b.disabled=true;operar(async()=>{try{const {data,error}=await db.functions.invoke("tappad-servicios-legales",{body:{accion:"solicitud",tipo:el("legal-type").value,detalle:el("legal-detail").value}});if(error||!data?.ok)throw Error("request");el("legal-detail").value="";await cargarLegal()}finally{b.disabled=false}})};
  async function disponibilidad(){
   bloquear();return; // Contratación bloqueada hasta liberación comercial.
   const g=generacion;
   const {data,error}=await db.functions.invoke("tappad-checkout-productivo",{method:"GET"});
   if(g!==generacion||error||!data?.ok)return;
   for(const b of botones)b.disabled=!(data.planes_habilitados?.includes(Number(b.dataset.plan))||(Number(b.dataset.plan)===1&&data.pilot_checkout_enabled));
  }
  for(const b of botones)b.onclick=async()=>{
   const plan=Number(b.dataset.plan);
   if(![1,3].includes(plan)||!confirm(plan===1?"Continuar a Mercado Pago: $449 MXN cada mes.":"Continuar a Mercado Pago: $4,490 MXN cada año."))return;
   const policy=legalDocs.find(d=>d.tipo==="politica_comercial");
   const preflight=await db.functions.invoke("tappad-checkout-productivo",{method:"GET"});
   const fecha=preflight.data?.fecha_cobro_informada;
   if(preflight.error||!fecha||!Number.isFinite(Date.parse(fecha)))return;
   if(!policy||!confirm("Primer cobro al autorizar el pago en Mercado Pago. Fecha de referencia: "+new Date(fecha).toLocaleString("es-MX",{timeZone:"America/Monterrey"})+" (hora de Saltillo). Autorizo expresamente los cobros recurrentes de "+(plan===1?"$449 MXN cada mes":"$4,490 MXN cada año")+" hasta cancelar la renovación."))return;
   bloquear();
   try{
    const {data,error}=await db.functions.invoke("tappad-checkout-productivo",{body:{plan_id:plan,confirm:"CREAR_CHECKOUT_PRODUCTIVO",consentimiento_recurrente:true,fecha_cobro_informada:fecha,version_politica:policy.version,importe:plan===1?449:4490,periodicidad:plan===1?"mensual":"anual"}});
    if(error||!data?.ok)throw Error("checkout");
    const link=new URL(data.checkout_url);
    if(link.protocol!=="https:"||!["www.mercadopago.com.mx","mercadopago.com.mx"].includes(link.hostname)||link.username||link.password||link.port||link.pathname!=="/subscriptions/checkout")throw Error("url");
    location.assign(link.href);
   }catch{status("No fue posible iniciar la contratación. Intenta nuevamente.");await disponibilidad();}
  };
  async function listarGiros(){
   const servicio=giros;if(!servicio)return;
   const rows=await servicio.seleccionados();if(servicio!==giros)return;
   const list=el("lista-giros");list.replaceChildren();
   for(const g of rows){
    const d=document.createElement("div");d.className="item";d.textContent=g.descripcion+" · "+g.origen+" ";
    const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent="Quitar";
    b.onclick=()=>operar(async()=>{if(servicio!==giros)return;await servicio.quitar(g.id);await listarGiros()});d.append(b);list.append(d);
   }
  }
  async function operar(fn){try{await fn();status("")}catch{status("No se pudo completar la operación. Intenta nuevamente.")}}
  async function cambiarEmpresa(){giros=crearServicioGiros(db,el("empresa").value);el("resultados-giros").replaceChildren();await listarGiros()}
  el("empresa").onchange=()=>operar(cambiarEmpresa);
  el("buscar-giros").onsubmit=e=>{e.preventDefault();operar(async()=>{const servicio=giros;const rows=await servicio.buscar(el("consulta-giro").value);if(servicio!==giros)return;const list=el("resultados-giros");list.replaceChildren();for(const g of rows){const d=document.createElement("div");d.className="item";d.textContent=g.sistema+" · "+g.descripcion+" ";const b=document.createElement("button");b.type="button";b.textContent="Agregar";b.onclick=()=>operar(async()=>{if(servicio!==giros)return;await servicio.agregarCatalogo(g);await listarGiros()});d.append(b);list.append(d)}if(!rows.length)item(list,"Sin coincidencias. Puedes agregar un giro manual.")})};
  el("manual-giro").onsubmit=e=>{e.preventDefault();operar(async()=>{await giros.agregarManual(el("texto-giro").value);el("texto-giro").value="";await listarGiros()})};
  const registroHabilitado=false; // Pendiente de aviso de privacidad definitivo.
  el("signup-button").disabled=!registroHabilitado;
  el("signup").onsubmit=async e=>{
   e.preventDefault();
   if(!registroHabilitado)return status("El registro público aún no está habilitado.");
   const email=el("signup-email").value.trim(),password=el("signup-password").value;
   if(password.length<12)return status("Usa al menos 12 caracteres.");
   el("signup-button").disabled=true;
   try{
    const {data,error}=await db.auth.signUp({email,password,options:{emailRedirectTo:location.origin+location.pathname}});
    if(error)throw error;
    if(data.session){await db.auth.signOut();status("Confirma tu correo antes de continuar.");}
    else status("Revisa tu correo para confirmar la cuenta.");
   }catch(e){status(e.code==="over_email_send_rate_limit"?"Espera unos minutos antes de solicitar otro correo.":e.code==="weak_password"?"Elige una contraseña más segura.":"No fue posible completar el registro. Revisa los datos e intenta nuevamente.");}
   finally{el("signup-password").value="";el("signup-button").disabled=!registroHabilitado;}
  };
  el("onboarding-form").onsubmit=e=>{e.preventDefault();operar(async()=>{const {error}=await db.rpc("tappad_registrar_cliente",{p_empresa:el("empresa-nueva").value,p_giros:el("giro-inicial").value});if(error)throw error;await refresh()})};
  async function load(user){
   const g=++generacion;
   bloquear();
   el("onboarding").hidden=true;el("legal").hidden=true;
   el("giros").hidden=true;giros=null;el("empresa").replaceChildren();
   show("panel");el("who").textContent=user.email||"Cuenta autenticada";
   for(const id of ["companies","subscriptions","payments"])el(id).replaceChildren();
   const {data:links,error:linkError}=await db.from("usuarios_clientes_tappad").select("cliente_id,rol");
   if(g!==generacion)return;
   if(linkError){status("No se pudieron consultar las empresas vinculadas.");return}
   if(!links?.length){el("onboarding").hidden=false;item(el("companies"),"Completa los datos de tu empresa cuando se habilite el registro.");return}
   const {data:empresas}=await db.rpc("tappad_mis_nombres_empresas");
   const nombre=id=>empresas?.find(x=>x.id===id)?.empresa||"Empresa "+id;
   const fecha=v=>v&&Number.isFinite(Date.parse(v))?new Intl.DateTimeFormat("es-MX",{dateStyle:"medium",timeStyle:"short",timeZone:"America/Monterrey"}).format(new Date(v)):"No definido";
   const entorno=v=>v==="mercadopago_produccion"?"Producción":v==="mercadopago_prueba"||v==="prueba"?"Prueba":"Entorno no confirmado";
   for(const link of links)item(el("companies"),nombre(link.cliente_id)+" · "+link.rol);
   for(const link of links){const o=document.createElement("option");o.value=link.cliente_id;o.textContent=nombre(link.cliente_id);el("empresa").append(o)}
   el("giros").hidden=false;await operar(cambiarEmpresa);
   if(g!==generacion)return;
   await cargarLegal();if(g!==generacion)return;await disponibilidad();if(g!==generacion)return;
   const ids=links.map(x=>x.cliente_id);
   const {data:subs,error:subError}=await db.from("suscripciones_tappad").select("id,cliente_id,estado,inicio,fin_periodo,plan_id,proveedor_cobro,renovacion_cancelada_en").in("cliente_id",ids);
   if(g!==generacion)return;
   if(subError)status("No se pudieron consultar las suscripciones.");
   else if(!subs?.length)item(el("subscriptions"),"No hay suscripciones registradas.");
   else for(const s of subs){
    const d=document.createElement("div");d.className="item";d.textContent=nombre(s.cliente_id)+" · "+entorno(s.proveedor_cobro)+" · Estado: "+s.estado+" · Vencimiento: "+fecha(s.fin_periodo);
    if(s.renovacion_cancelada_en){item(d,"Renovación cancelada. El periodo pagado conserva su vigencia.");const receipt=document.createElement("button");receipt.type="button";receipt.textContent="Descargar comprobante";receipt.onclick=()=>{const blob=new Blob(["TAPPAD Radar\nComprobante de cancelación de renovación\nSuscripción: "+s.id+"\nCancelación registrada: "+s.renovacion_cancelada_en+"\nVigencia registrada: "+(s.fin_periodo||"No definida")+"\nNo se realizarán futuras renovaciones de esta suscripción."],{type:"text/plain;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="cancelacion-tappad-"+s.id+".txt";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};d.append(receipt);}
    else if(s.proveedor_cobro==="mercadopago_produccion"&&["activa","pendiente","vencida","suspendida"].includes(s.estado)){
     const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent="Cancelar renovación";
     b.disabled=config.CANCELACION_PUBLICA!==true;
     b.onclick=async()=>{if(!confirm("¿Cancelar futuros cobros? Conservarás el periodo pagado. No habrá reembolso por cancelación voluntaria, salvo obligación legal."))return;b.disabled=true;
      try{const {data,error}=await db.functions.invoke("tappad-cancelar-renovacion",{body:{suscripcion_id:s.id,confirm:"CANCELAR_RENOVACION"}});if(error||!data?.renovacion_cancelada)throw Error("cancel");await refresh();status("Renovación cancelada y confirmada por Mercado Pago.");}
      catch{status("No se pudo confirmar la cancelación. Intenta nuevamente.");b.disabled=false;}
     };d.append(b);
    }el("subscriptions").append(d);
   }
   if(subs?.length){
    const {data:pays,error:payError}=await db.from("pagos_tappad").select("suscripcion_id,monto_mxn,estado,fecha_pago,proveedor_cobro").in("suscripcion_id",subs.map(x=>x.id));
    if(g!==generacion)return;
    if(payError)status("No se pudo consultar el historial de pagos.");
    else if(!pays?.length)item(el("payments"),"No hay pagos registrados.");
    else for(const p of pays)item(el("payments"),"$"+Number(p.monto_mxn).toFixed(2)+" MXN · "+p.estado+" · "+entorno(p.proveedor_cobro)+" · "+fecha(p.fecha_pago));
   }else item(el("payments"),"No hay pagos registrados.");
  }
  const recovery=()=>new URLSearchParams(location.hash.slice(1)).get("type")==="recovery";
  db.auth.onAuthStateChange((event)=>{if(event==="PASSWORD_RECOVERY"){recuperando=true;show("reset")}});
  el("forgot").addEventListener("click",async()=>{const email=el("email").value.trim();if(!email){status("Escribe tu correo electrónico para solicitar el restablecimiento.");return}const {error}=await db.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});status(error?"No fue posible solicitar el correo de restablecimiento.":"Si la cuenta existe, recibirás instrucciones por correo.")});
  el("reset-form").addEventListener("submit",async e=>{e.preventDefault();const password=el("new-password").value;const {error}=await db.auth.updateUser({password});el("new-password").value="";if(error){status(error.code==="same_password"?"La nueva contraseña debe ser diferente de la anterior.":error.code==="weak_password"?"Elige una contraseña más segura.":"No fue posible establecer la contraseña. Solicita otro enlace si expiró.");return}recuperando=false;history.replaceState(null,"",location.pathname);status("Contraseña actualizada.");await refresh()});
  async function refresh(){const {data:{user},error}=await db.auth.getUser();if(error||!user){show("auth");return}if(recuperando||recovery()){show("reset");return}await load(user)}
  el("login").addEventListener("submit",async e=>{e.preventDefault();status("");const email=el("email").value.trim(),password=el("password").value;const {error}=await db.auth.signInWithPassword({email,password});el("password").value="";if(error){status("No se pudo iniciar sesión. Revisa tus credenciales.");return}await refresh()});
  el("logout").addEventListener("click",async()=>{++generacion;bloquear();giros=null;legalDocs=[];el("legal").hidden=true;el("legal-docs").replaceChildren();el("legal-history").replaceChildren();el("legal-detail").value="";await db.auth.signOut();el("giros").hidden=true;for(const id of ["companies","subscriptions","payments","lista-giros","resultados-giros","empresa"])el(id).replaceChildren();show("auth");status("")});
  await refresh();
 }
}