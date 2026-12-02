"""Entrega SECOP controlada. Por defecto solo preflight; --enviar-real requiere habilitacion explicita.
No modifica codigo ni workflows de ComprasMX.
"""
import argparse, json, os, smtplib, ssl, html, subprocess
from datetime import datetime,timedelta
from email.message import EmailMessage
from pathlib import Path
from zoneinfo import ZoneInfo
from motor_alertas_secop import consultar, PERMITIDOS, preferencias_clientes, coincidencias_secop

ROOT=Path(__file__).resolve().parent
LOGO=ROOT/"assets"/"logo_tappad.png"
MARCA=ROOT/"documentos_secop_lote"/"envios_secop"
REMITENTE="tappadcons@gmail.com"

def api(metodo,tabla,params=None,datos=None):
    from urllib.request import Request,urlopen
    from urllib.parse import urlencode
    base=os.environ["SUPABASE_URL"].rstrip("/")
    clave=os.getenv("SUPABASE_ADMIN_KEY") or os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if not clave:raise SystemExit("Falta credencial Supabase")
    url=base+"/rest/v1/"+tabla+("?"+urlencode(params) if params else "")
    headers={"apikey":clave,"Authorization":"Bearer "+clave,"Content-Type":"application/json","Accept":"application/json"}
    if datos is not None:headers["Prefer"]="return=representation"
    req=Request(url,headers=headers,method=metodo,data=json.dumps(datos).encode() if datos is not None else None)
    with urlopen(req,timeout=35) as r:
        body=r.read()
        return json.loads(body) if body else None

def acceso_comercial_vigente(cliente_id, ahora=None):
    """Fail-closed: una cuenta activa no equivale a una suscripcion pagada.

    Consulta solo lectura. No modifica estados ni autoriza cuentas de prueba.
    """
    ahora = ahora or datetime.now(ZoneInfo("UTC"))
    filas = api("GET", "acceso_comercial_tappad", {
        "select": "cliente_id,suscripcion_id,estado,vigente_hasta",
        "cliente_id": "eq." + str(int(cliente_id)),
        "limit": "2",
    })
    if not isinstance(filas, list) or len(filas) != 1:
        return False
    acceso = filas[0]
    if acceso.get("estado") != "habilitado" or not acceso.get("vigente_hasta"):
        return False
    try:
        fin = datetime.fromisoformat(str(acceso["vigente_hasta"]).replace("Z", "+00:00"))
        if fin.tzinfo is None or fin <= ahora:
            return False
    except (ValueError, TypeError):
        return False
    try:
        suscripcion_id = int(acceso["suscripcion_id"])
        if suscripcion_id <= 0:
            return False
    except (ValueError, TypeError, KeyError):
        return False
    subs = api("GET", "suscripciones_tappad", {
        "select": "id,cliente_id,estado,fin_periodo,proveedor_cobro",
        "id": "eq." + str(suscripcion_id),
        "cliente_id": "eq." + str(int(cliente_id)),
        "limit": "2",
    })
    if not isinstance(subs, list) or len(subs) != 1:
        return False
    sub = subs[0]
    proveedores = {x.strip() for x in os.getenv("TAPPAD_PROVEEDORES_COMERCIALES", "").split(",") if x.strip()}
    proveedores = {x for x in proveedores if "prueba" not in x.casefold() and "test" not in x.casefold()}
    if sub.get("estado") != "activa" or sub.get("proveedor_cobro") not in proveedores:
        return False
    try:
        periodo = datetime.fromisoformat(str(sub["fin_periodo"]).replace("Z", "+00:00"))
        if periodo.tzinfo is None or periodo <= ahora or fin > periodo:
            return False
    except (ValueError, TypeError):
        return False
    # No basta un estado editable de suscripcion: exigir activacion aplicada
    # respaldada por pago comercial conciliado y periodo coincidente.
    activaciones = api("GET", "activaciones_comerciales_tappad", {
        "select": "cliente_id,suscripcion_id,pago_id,estado,periodo_inicio,periodo_fin",
        "cliente_id": "eq." + str(int(cliente_id)),
        "suscripcion_id": "eq." + str(suscripcion_id),
        "estado": "eq.aplicada",
        "limit": "100",
    })
    if not isinstance(activaciones, list):
        return False
    for activacion in activaciones:
        if (activacion.get("estado") != "aplicada" or
            activacion.get("cliente_id") != int(cliente_id) or
            activacion.get("suscripcion_id") != suscripcion_id):
            continue
        try:
            inicio = datetime.fromisoformat(str(activacion["periodo_inicio"]).replace("Z", "+00:00"))
            cierre = datetime.fromisoformat(str(activacion["periodo_fin"]).replace("Z", "+00:00"))
            pago_id = int(activacion["pago_id"])
            if (inicio.tzinfo is None or cierre.tzinfo is None or
                not (inicio <= ahora < cierre) or fin > cierre or pago_id <= 0):
                continue
        except (ValueError, TypeError, KeyError):
            continue
        pagos = api("GET", "pagos_tappad", {
            "select": "id,suscripcion_id,estado,proveedor_cobro,referencia_externa",
            "id": "eq." + str(pago_id),
            "suscripcion_id": "eq." + str(suscripcion_id),
            "limit": "2",
        })
        if (isinstance(pagos, list) and len(pagos) == 1 and
            pagos[0].get("id") == pago_id and
            pagos[0].get("suscripcion_id") == suscripcion_id and
            pagos[0].get("estado") == "pagado" and
            pagos[0].get("proveedor_cobro") == sub["proveedor_cobro"] and
            pagos[0].get("referencia_externa")):
            return True
    return False


def actualizar(cid,lid,estado,detalle=None):
    datos={"estado":estado,"ultimo_error":detalle,"actualizado_en":datetime.now(ZoneInfo("UTC")).isoformat()}
    if estado=="enviado":datos["enviado_en"]=datetime.now(ZoneInfo("UTC")).isoformat()
    resultado=api("PATCH","notificaciones_enviadas",
        {"cliente_id":"eq."+str(cid),"licitacion_id":"eq."+str(lid),"estado":"eq.procesando"},
        datos)
    if not isinstance(resultado,list) or len(resultado)!=1:
        raise RuntimeError("Estado de notificacion no confirmado: requiere conciliacion")

def fmt(x):
    if not x:return "Fecha no disponible, verificar informacion oficial"
    try:
        return datetime.fromisoformat(str(x).replace("Z","+00:00")).strftime("%d/%m/%Y, %H:%M")
    except (ValueError, TypeError):
        return "Fecha no disponible, verificar informacion oficial"

def calendario_comercial(l, actual):
    """Usar el calendario vigente registrado, sin borrar fechas por fallos de descarga local."""
    resultado=dict(l)
    resultado["fecha_publicacion"]=actual.get("fecha_publicacion")
    for campo in ("fecha_junta_aclaraciones","fecha_apertura","fecha_fallo_programado"):
        resultado[campo]=actual.get(campo) if actual.get("validacion_calendario")=="preliminar_documental" else None
    return resultado

def mensaje_html(l,hits):
    campos=[
        ("Descripción del procedimiento",l.get("nombre_procedimiento") or l.get("descripcion") or ""),
        ("Número de procedimiento",l["numero_procedimiento"]),
        ("Fecha de publicación",fmt(l.get("fecha_publicacion"))),
        ("Fecha de Junta de aclaraciones",fmt(l.get("fecha_junta_aclaraciones"))),
        ("Fecha de apertura de proposiciones",fmt(l.get("fecha_apertura"))),
        ("Fecha de fallo programado",fmt(l.get("fecha_fallo_programado"))),
        ("Coincidencia comercial",", ".join(hits))]
    filas="".join("<tr><td style='padding:10px;border-bottom:1px solid #ddd'><b>"+html.escape(k)+"</b></td><td style='padding:10px;border-bottom:1px solid #ddd'>"+html.escape(str(v))+"</td></tr>" for k,v in campos)
    cuerpo="<html><body style='font-family:Arial,sans-serif;color:#15243a'><img src='cid:tappad-logo' alt='TAPPAD' width='180' style='display:block;max-width:180px;height:auto'><h2>TAPPAD Radar</h2><p>Nueva oportunidad en SECOP Coahuila</p><table>"+filas+"</table><p>Fechas preliminares extraídas de documentos; verificar modificaciones oficiales posteriores.</p><p>TAPPAD Consultoría ofrece asesoría para participar.</p></body></html>"
    return cuerpo, "\n".join(k+": "+str(v) for k,v in campos)

def obtener_clave_gmail():
    clave=os.getenv("SMTP_APP_PASSWORD") or os.getenv("GMAIL_APP_PASSWORD") or os.getenv("SMTP_PASSWORD")
    if clave:
        return clave
    if os.name!="nt":
        raise SystemExit("Falta contrasena de aplicacion Gmail en entorno")
    # Export-Clixml usa DPAPI del usuario Windows que guardo el archivo.
    # Nunca pasar la clave por argumentos, variables persistentes ni bitacoras.
    script=r"""
$ErrorActionPreference='Stop'
$archivo=Join-Path $env:APPDATA 'TAPPAD\\gmail_secop.xml'
if (-not (Test-Path -LiteralPath $archivo)) { exit 21 }
$c=Import-Clixml -LiteralPath $archivo
if ($c.UserName -ne 'tappadcons@gmail.com') { exit 22 }
[Console]::Out.Write($c.GetNetworkCredential().Password)
"""
    resultado=subprocess.run(
        ["powershell.exe","-NoProfile","-NonInteractive","-Command","-"],
        input=script, text=True, capture_output=True, timeout=20, check=False)
    if resultado.returncode or not resultado.stdout:
        raise SystemExit("No se pudo abrir credencial Gmail DPAPI en la tarea Windows; verificar mismo usuario y archivo")
    return resultado.stdout

def oportunidad_vigente(l, ahora, referencias_vigentes):
    from validador_plazo_oficial import _fecha_apertura, ZONA_OPERATIVA
    if str(l.get("estatus") or "").strip().casefold()!="vigente":
        return False
    apertura=_fecha_apertura(l.get("fecha_apertura"))
    if apertura is not None:
        return apertura>ahora.astimezone(ZONA_OPERATIVA)
    return str(l.get("numero_procedimiento") or "").strip().casefold() in referencias_vigentes

def referencias_actuales(ahora):
    try:
        lote=json.loads((ROOT/"secop_hoy_vigentes.json").read_text(encoding="utf-8-sig"))
        if lote.get("fecha_consulta")!=ahora.date().isoformat() or lote.get("errores") or not lote.get("filtros_aplicados"):
            return set()
        return {str(r["documentos_referencia"]).strip().casefold() for r in lote["registros"] if str(r.get("estatus","")).strip().casefold()=="vigente"}
    except (OSError,ValueError,KeyError,TypeError):
        return set()

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--fecha",help="Fecha de publicacion AAAA-MM-DD; por defecto hoy")
    p.add_argument("--enviar-real",action="store_true",help="Reservar y enviar correos autorizados")
    p.add_argument("--prueba-controlada",action="store_true",help="Solo piloto E108 con cliente 4, requiere autorizacion explicita")
    args=p.parse_args()
    if args.prueba_controlada and (not args.enviar_real or os.getenv("TAPPAD_SECOP_PRUEBA")!="SI"):
        raise SystemExit("Prueba controlada bloqueada: requiere --enviar-real y TAPPAD_SECOP_PRUEBA=SI")
    ahora=datetime.now(ZoneInfo("America/Monterrey"))
    fecha=args.fecha or (ahora.date()-timedelta(days=2)).isoformat()
    datetime.strptime(fecha,"%Y-%m-%d")
    lic=consultar("licitaciones",{
        "select":"id,numero_procedimiento,nombre_procedimiento,descripcion,fecha_publicacion,fecha_junta_aclaraciones,fecha_apertura,fecha_fallo_programado,validacion_calendario,fuente,estatus",
        "fuente":"eq.SECOP Coahuila","estatus":"ilike.vigente",
        "fecha_publicacion":"gte."+fecha+"T00:00:00",
        "and":"(fecha_publicacion.lt."+(ahora.date()+timedelta(days=1)).isoformat()+"T00:00:00)",
        "limit":"1000"})
    clientes=consultar("clientes",{"select":"id,empresa,correo,palabras_clave,activo","activo":"eq.true","limit":"1000"})
    coberturas, giros = preferencias_clientes()
    ocupados=consultar("notificaciones_enviadas",{"select":"cliente_id,licitacion_id,estado","limit":"10000"})
    ocup={(int(x["cliente_id"]),int(x["licitacion_id"])) for x in ocupados}
    from indice_documental_secop import leer, clave as clave_documental
    indice=leer(ROOT/"documentos_secop_lote")
    referencias_vigentes=referencias_actuales(ahora)
    tareas=[]
    for l in lic:
        if not oportunidad_vigente(l,ahora,referencias_vigentes):continue
        entrada=indice.get(clave_documental(l["numero_procedimiento"]))
        desc=" ".join((l.get("nombre_procedimiento") or "",l.get("descripcion") or ""))
        for c in clientes:
            if args.prueba_controlada and (l["id"]!=2754 or c["id"]!=4):continue
            if (c["id"],l["id"]) in ocup:continue
            hits=(["Prueba controlada de entrega SECOP"] if args.prueba_controlada else
                  coincidencias_secop(c,l,coberturas,giros))
            if not hits:continue
            destino=(c.get("correo") or "").strip().casefold()
            tareas.append((c,l,hits,destino))
    if args.prueba_controlada and len(tareas)!=1:
        raise SystemExit("Piloto bloqueado: se esperaba exactamente una alerta nueva E108/cliente 4")
    print("SECOP PREFLIGHT | fecha:",fecha,"| licitaciones:",len(lic),"| clientes activos:",len(clientes),"| pendientes:",len(tareas))
    for c,l,hits,destino in tareas:
        print("CANDIDATA",l["numero_procedimiento"],"| cliente",c["id"],"|",destino,"|",", ".join(hits))
    if not args.enviar_real:
        print("SIMULACION: sin correos ni escrituras Supabase.")
        return
    if os.getenv("TAPPAD_SECOP_ENVIO_REAL")!="SI":
        raise SystemExit("Envio SECOP bloqueado: falta TAPPAD_SECOP_ENVIO_REAL=SI")
    # Comprobar elegibilidad antes de abrir SMTP o reservar notificaciones.
    # No enviar ni reservar si la consulta de vigencia falla.
    elegibles = []
    piloto = os.getenv("TAPPAD_PILOTO_REAL") == "SI"
    pilotos = {1:"gerardotapia112188@gmail.com",4:"tappadcons@gmail.com"}
    for c, l, hits, destino in tareas:
        if piloto and (c["id"] not in pilotos or destino != pilotos[c["id"]]):
            continue
        if not (piloto and c["id"] in pilotos and destino == pilotos[c["id"]]) and not acceso_comercial_vigente(c["id"]):
            print("BLOQUEADO: acceso comercial sin vigencia confirmada", c["id"], l["id"])
            continue
        elegibles.append((c, l, hits, destino))
    if not elegibles:
        print("SIN DESTINATARIOS COMERCIALES HABILITADOS: sin correos ni reservas.")
        return
    if piloto and any(destino not in PERMITIDOS for _,_,_,destino in elegibles):
        raise SystemExit("Envio bloqueado: cliente habilitado fuera de lista cerrada de prueba")
    if not LOGO.is_file():raise SystemExit("Falta assets/logo_tappad.png")
    clave=obtener_clave_gmail()
    if os.getenv("SMTP_USER",REMITENTE).casefold()!=REMITENTE:
        raise SystemExit("Remitente no autorizado")
    config=consultar("configuracion_operativa_tappad",{"select":"clave,valor","clave":"eq.alertas_automaticas_habilitadas"})
    if not config or str(config[0]["valor"]).strip().lower()!="true":
        raise SystemExit("Interruptor global de alertas desactivado")
    MARCA.mkdir(parents=True,exist_ok=True)
    for c,l,hits,destino in elegibles:
        cid,lid=c["id"],l["id"]
        # Segunda comprobacion inmediata antes de reservar: revocaciones recientes.
        if not (piloto and cid in pilotos and destino == pilotos[cid]) and not acceso_comercial_vigente(cid):
            print("BLOQUEADO: vigencia revocada antes de reserva", cid, lid)
            continue
        marker=MARCA/(str(cid)+"_"+str(lid)+".json")
        if marker.exists():
            print("BLOQUEADO: marca local existente",cid,lid)
            continue
        filas=api("GET","licitaciones",{"id":"eq."+str(lid),"select":"id,numero_procedimiento,estatus,fecha_publicacion,fecha_junta_aclaraciones,fecha_apertura,fecha_fallo_programado,fuente,validacion_calendario"})
        if len(filas)!=1 or not oportunidad_vigente(filas[0],datetime.now(ZoneInfo("America/Monterrey")),referencias_actuales(datetime.now(ZoneInfo("America/Monterrey")))):
            print("BLOQUEADO: vigencia documental no confirmada",cid,lid)
            continue
        l=calendario_comercial(l, filas[0])
        # Reserva atomica compartida con ComprasMX. Nunca se reintenta un estado procesando/error.
        reservado=api("POST","rpc/tappad_reservar_lote",datos={"p_cliente":cid,"p_licitaciones":[lid]})
        if reservado is not True:
            print("RESERVA NO AUTORIZADA:",cid,lid)
            continue
        PORTAL="https://www.sefincoahuila.gob.mx/sistemas/Secop/Convocatoria"
        cuerpo,plano=mensaje_html(l,hits)
        aviso="Consulte el procedimiento por su numero en el portal oficial; confirme fechas y modificaciones vigentes."
        cuerpo=cuerpo.replace("</body>","<p>"+html.escape(aviso)+" <a href=\""+PORTAL+"\">Portal oficial SECOP</a></p></body>")
        plano+="\n"+aviso+" "+PORTAL
        mensaje=EmailMessage()
        mensaje["From"]=REMITENTE
        mensaje["To"]=destino
        mensaje["Subject"]="TAPPAD Radar | SECOP Coahuila | "+l["numero_procedimiento"]
        mensaje.set_content(plano+"\n\nFechas preliminares; verificar modificaciones oficiales.")
        leyenda_legal = "TAPPAD Radar es un servicio privado de identificación de oportunidades de contratación pública. La información proporcionada tiene carácter informativo y proviene de fuentes públicas. Antes de participar, verifica las fechas, requisitos, modificaciones y condiciones directamente en la fuente oficial. La suscripción no incluye asesoría especializada ni garantiza la adjudicación de contratos."
        mensaje.set_content(mensaje.get_content().rstrip()+"\n\n"+leyenda_legal)
        pie_legal = "<p style='font-size:12px;color:#536274;border-top:1px solid #ddd;padding-top:12px'>"+leyenda_legal+"</p>"
        cuerpo = cuerpo.replace("</body>",pie_legal+"</body>",1) if "</body>" in cuerpo else cuerpo+pie_legal
        mensaje.add_alternative(cuerpo,subtype="html")
        mensaje.get_payload()[-1].add_related(LOGO.read_bytes(),maintype="image",subtype="png",cid="<tappad-logo>",filename="logo_tappad.png",disposition="inline")
        try:
            from smtp_recuperacion import conectar_seguro
            with conectar_seguro(lambda: smtplib.SMTP_SSL("smtp.gmail.com",465,context=ssl.create_default_context(),timeout=40), lambda smtp: smtp.login(REMITENTE,clave)) as smtp:
                smtp.send_message(mensaje)
        except Exception as exc:
            actualizar(cid,lid,"error","ENTREGA INCIERTA: "+str(exc)[:180])
            raise SystemExit("SMTP incierto: revisar manualmente, NO reintentar") from exc
        marker.write_text(json.dumps({"cliente_id":cid,"licitacion_id":lid,"smtp":"aceptado","fecha":ahora.isoformat()}),encoding="utf-8")
        from conciliacion_entregas import confirmar_aceptacion
        confirmar_aceptacion(lambda c,l: actualizar(c,l,"enviado"), lambda c,l: api("GET","notificaciones_enviadas",{"cliente_id":"eq."+str(c),"licitacion_id":"eq."+str(l),"select":"estado,enviado_en"}),cid,lid)
        print("SMTP ACEPTADO Y REGISTRADO:",cid,lid)
    print("FIN. Aceptacion SMTP no confirma lectura.")

if __name__=="__main__":main()
