"""Motor de entrega TAPPAD Radar v1.
Por defecto SOLO simula. Para enviar exige --enviar-real y TAPPAD_ENVIO_REAL=SI.
El envio real requiere SMTP_USER, SMTP_APP_PASSWORD y SUPABASE_ADMIN_KEY.
Los estados procesando/error NO se reintentan automaticamente: conciliacion manual.
"""
import argparse, hashlib, json, os, smtplib
from email.message import EmailMessage
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from diagnosticar_vigencia_v4 import consulta
from compuerta_alertas_v3 import evaluar
from datetime import datetime
from zoneinfo import ZoneInfo
from plantilla_correo_html import construir_correo_html
from control_notificaciones import autorizar_envio_real

BASE=Path(__file__).resolve().parent
MANIFIESTO=BASE/"manifiesto_notificaciones_tappad.json"
HTML_DIR=BASE/"borradores_gmail_tappad_v3"
LOGO=BASE/"assets/logo_tappad.png"

def api(metodo, tabla, parametros=None, datos=None, prefer=None):
    base=os.environ["SUPABASE_URL"].rstrip("/")
    clave=os.environ.get("SUPABASE_ADMIN_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not clave: raise RuntimeError("Falta clave privada Supabase")
    url=base+"/rest/v1/"+tabla+("?"+urlencode(parametros) if parametros else "")
    headers={"apikey":clave,"Authorization":"Bearer "+clave,"Content-Type":"application/json"}
    if prefer: headers["Prefer"]=prefer
    req=Request(url,data=json.dumps(datos).encode("utf-8") if datos is not None else None,headers=headers,method=metodo)
    try:
        with urlopen(req,timeout=30) as resp:
            cuerpo=resp.read()
            return json.loads(cuerpo) if cuerpo else []
    except HTTPError as e:
        raise RuntimeError("Supabase HTTP "+str(e.code)+": "+e.read().decode("utf-8","replace")[:400]) from e

def actualizar(cliente_id,ids,estado,detalle=None):
    for lid in ids:
        campos={"estado":estado,"ultimo_error":detalle,"actualizado_en":datetime.now(ZoneInfo("UTC")).isoformat()}
        if estado=="enviado": campos["enviado_en"]=datetime.now(ZoneInfo("UTC")).isoformat()
        r=api("PATCH","notificaciones_enviadas",{"cliente_id":"eq."+str(cliente_id),"licitacion_id":"eq."+str(lid),"estado":"eq.procesando"},campos,"return=representation")
        if len(r)!=1: raise RuntimeError("No se pudo confirmar estado para licitacion "+str(lid))

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--enviar-real",action="store_true")
    args=p.parse_args()
    manifiesto=json.loads(MANIFIESTO.read_text(encoding="utf-8"))
    if manifiesto.get("modo")!="SOLO_PREPARACION": raise SystemExit("Manifiesto no valido")
    clientes={c["id"]:c for c in consulta("clientes","id,empresa,correo,activo",{"activo":"eq.true"})}
    licitaciones={l["id"]:l for l in consulta("licitaciones","id,fuente,numero_procedimiento,nombre_procedimiento,descripcion,fecha_publicacion,fecha_junta_aclaraciones,fecha_apertura,fecha_fallo_programado,url_procedimiento,estatus,validacion_calendario")}
    registros=consulta("notificaciones_enviadas","cliente_id,licitacion_id,estado")
    ocupados={(r["cliente_id"],r["licitacion_id"]) for r in registros}
    ahora=datetime.now(ZoneInfo("America/Monterrey")).replace(tzinfo=None)
    piloto = os.getenv("TAPPAD_PILOTO_REAL") == "SI"
    pilotos = {1:"gerardotapia112188@gmail.com",4:"tappadcons@gmail.com"}
    tareas=[]
    for lote in manifiesto["proveedores"]:
        cid=lote["cliente_id"]; cliente=clientes.get(cid)
        if not cliente: raise SystemExit("Proveedor inactivo o inexistente: "+str(cid))
        destino=str(cliente.get("correo") or "").strip()
        if not destino or "@" not in destino: raise SystemExit("Correo invalido para proveedor "+str(cid))
        if piloto and (cid not in pilotos or destino.casefold()!=pilotos[cid]):
            print("OMITIDO: fuera de piloto",cid)
            continue
        ids=lote["licitacion_ids"]
        if len(set(ids))!=len(ids) or not ids: raise SystemExit("Identificadores duplicados/vacios")
        for lid in ids:
            l=licitaciones.get(lid)
            if not l: raise SystemExit("Licitacion no encontrada")
            if str(l.get("fuente") or "").strip().casefold() not in ("comprasmx","secop coahuila"):
                raise SystemExit("Fuente no admitida para licitacion "+str(lid))
            if (cid,lid) in ocupados: raise SystemExit("Notificacion existente: revisar manualmente "+str(cid)+"/"+str(lid))
            ok,motivo=evaluar(l,cid,set(),ahora)
            if not ok: raise SystemExit("Licitacion bloqueada: "+motivo)
        archivo=HTML_DIR/lote["html"]
        if archivo.name!=lote["html"]: raise SystemExit("Ruta HTML no valida")
        contenido=archivo.read_bytes()
        if hashlib.sha256(contenido).hexdigest()!=lote["sha256_html"]: raise SystemExit("HTML modificado")
        if any(str(licitaciones[lid].get("fuente") or "").strip().casefold()=="secop coahuila" and (str(licitaciones[lid].get("validacion_calendario") or "").strip().casefold()!="verificado" or not licitaciones[lid].get("fecha_apertura")) for lid in ids):
            html=contenido.decode("utf-8")
            if "revisar" not in html.casefold() or ("bases" not in html.casefold() and "documento" not in html.casefold()):
                raise SystemExit("Aviso obligatorio de revision documental ausente en HTML SECOP: "+str(cid))
        # El emisor utiliza la plantilla corporativa aprobada, conservando el manifiesto validado.
        html=construir_correo_html(cliente["empresa"],[licitaciones[lid] for lid in ids])
        obligatorios=("cid:tappad-logo","TAPPAD Consultoría ofrece asesoría",
                      "Descripción completa:","Número de procedimiento:",
                      "Fecha de publicación:","Fecha de Junta de aclaraciones:",
                      "Fecha de apertura de proposiciones:","Fecha de fallo:",
                      "Enlace a documentos del procedimiento:")
        if not all(campo in html for campo in obligatorios):
            raise SystemExit("Plantilla corporativa incompleta; envio bloqueado")
        tareas.append((cid,destino,ids,html))
    print("PREFLIGHT:",len(tareas),"correos;",sum(len(t[2]) for t in tareas),"oportunidades")
    if not args.enviar_real:
        print("MODO SEGURO: sin SMTP y sin escrituras Supabase")
        return
    if os.environ.get("TAPPAD_ENVIO_REAL")!="SI": raise SystemExit("Envio real deshabilitado por configuracion")
    # Piloto cerrado: no enviar a destinatarios ajenos a las dos cuentas autorizadas.
    destinos_piloto={"tappadcons@gmail.com","gerardotapia112188@gmail.com"}
    if piloto and any(destino.casefold() not in destinos_piloto for _,destino,_,_ in tareas):
        raise SystemExit("Envio real bloqueado: destinatario fuera del piloto autorizado")
    configuraciones=consulta("configuracion_operativa_tappad","clave,valor",{"clave":"eq.alertas_automaticas_habilitadas"})
    config={fila["clave"]:fila["valor"] for fila in configuraciones}
    if str(config.get("alertas_automaticas_habilitadas","false")).strip().lower()!="true":
        raise SystemExit("Interruptor general de alertas desactivado; sin SMTP ni reservas")
    for cid,destino,ids,html in tareas:
        for lid in ids:
            ok,motivo=autorizar_envio_real(config,licitaciones[lid],ahora=ahora)
            if not ok: raise SystemExit("Envio bloqueado por compuerta final: "+motivo)
    # Misma politica de acceso comercial utilizada por SECOP.
    # Fail-closed: una suscripcion de prueba no habilita alertas de ComprasMX.
    from entregar_alertas_secop import acceso_comercial_vigente
    for cid, destino, ids, html in tareas:
        if not (piloto and cid in pilotos and destino.casefold()==pilotos[cid]) and not acceso_comercial_vigente(cid):
            raise SystemExit("Envio bloqueado: cliente sin acceso comercial vigente " + str(cid))
    if not os.environ.get("SMTP_USER") or not os.environ.get("SMTP_APP_PASSWORD"): raise SystemExit("Faltan secretos SMTP")
    if not LOGO.is_file(): raise SystemExit("Falta logo PNG")
    logo=LOGO.read_bytes()
    for cid,destino,ids,html in tareas:
        # Revalidar inmediatamente antes de reservar el lote.
        if not (piloto and cid in pilotos and destino.casefold()==pilotos[cid]) and not acceso_comercial_vigente(cid):
            raise SystemExit("Envio bloqueado: vigencia comercial revocada " + str(cid))
        for lid in ids:
            filas=api("GET","licitaciones",{"id":"eq."+str(lid),"select":"id,estatus,fecha_apertura,fuente"})
            if len(filas)!=1 or not autorizar_envio_real(config,filas[0])[0]:
                raise SystemExit("Vigencia no confirmada antes de reserva")
        # Reserva atomica PostgreSQL: lote completo o ninguna reserva.
        try:
            reservado=api("POST","rpc/tappad_reservar_lote",None,{"p_cliente":cid,"p_licitaciones":ids})
        except Exception as exc:
            raise SystemExit("Reserva atomica rechazada. NO se envia: "+str(exc)) from exc
        if reservado is not True:
            raise SystemExit("Reserva no confirmada. NO se envia.")
        mensaje=EmailMessage()
        mensaje["From"]=os.environ["SMTP_USER"]
        mensaje["To"]=destino
        mensaje["Subject"]="TAPPAD Radar | Nuevas oportunidades"
        mensaje.set_content("Consulta las oportunidades de TAPPAD Radar en la version HTML de este mensaje.")
        leyenda_legal = "TAPPAD Radar es un servicio privado de identificación de oportunidades de contratación pública. La información proporcionada tiene carácter informativo y proviene de fuentes públicas. Antes de participar, verifica las fechas, requisitos, modificaciones y condiciones directamente en la fuente oficial. La suscripción no incluye asesoría especializada ni garantiza la adjudicación de contratos."
        mensaje.set_content(mensaje.get_content().rstrip()+"\n\n"+leyenda_legal)
        pie_legal = "<p style='font-size:12px;color:#536274;border-top:1px solid #ddd;padding-top:12px'>"+leyenda_legal+"</p>"
        html = html.replace("</body>",pie_legal+"</body>",1) if "</body>" in html else html+pie_legal
        mensaje.add_alternative(html,subtype="html")
        mensaje.get_payload()[-1].add_related(logo,maintype="image",subtype="png",cid="<tappad-logo>",filename="logo_tappad.png",disposition="inline")
        try:
            from smtp_recuperacion import conectar_seguro
            def autenticar(smtp):
                smtp.ehlo();smtp.starttls();smtp.ehlo()
                smtp.login(os.environ["SMTP_USER"],os.environ["SMTP_APP_PASSWORD"])
            with conectar_seguro(lambda: smtplib.SMTP("smtp.gmail.com",587,timeout=35), autenticar) as smtp:
                smtp.send_message(mensaje)
        except Exception as exc:
            # Puede haber aceptacion SMTP antes del error: NO reintentar automaticamente.
            actualizar(cid,ids,"error","ENTREGA INCIERTA: "+str(exc)[:200])
            raise SystemExit("Envio no confirmado. Requiere conciliacion manual.") from exc
        from conciliacion_entregas import confirmar_aceptacion
        for lid in ids:
            confirmar_aceptacion(lambda c,l: actualizar(c,[l],"enviado"), lambda c,l: api("GET","notificaciones_enviadas",{"cliente_id":"eq."+str(c),"licitacion_id":"eq."+str(l),"select":"estado,enviado_en"}),cid,lid)
        print("SMTP aceptado y registrado para proveedor",cid,"| oportunidades:",len(ids))
    print("Lote completado. Aceptacion SMTP no equivale a lectura por destinatario.")

if __name__=="__main__": main()
