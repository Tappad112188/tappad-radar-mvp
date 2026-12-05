import os,json,smtplib,ssl,urllib.request
from email.message import EmailMessage
from datetime import datetime,timezone
DEST="tappadcons@gmail.com"

def api(table,query="",body=None,method=None):
    key=os.environ["SUPABASE_ADMIN_KEY"]
    req=urllib.request.Request(os.environ["SUPABASE_URL"].rstrip("/")+"/rest/v1/"+table+"?"+query,method=method,headers={"apikey":key,"Authorization":"Bearer "+key,"Content-Type":"application/json","Prefer":"resolution=ignore-duplicates,return=representation"},data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(req,timeout=20) as r: return json.load(r)

def message(i):
    m=EmailMessage()
    m["From"]=DEST
    m["To"]=DEST
    m["Subject"]="TAPPAD Radar | Incidencia administrativa #"+str(i["id"])
    m["Message-ID"]="<incidencia-"+str(i["id"])+"@tappad-radar>"
    m.set_content("Componente: "+i["componente"]+"\nTipo: "+i["tipo"]+"\nDetalle: "+i["detalle"]+"\nDetectado (UTC): "+i["detectado_en"]+"\n\nRevisar bitacora y ejecucion original. La ausencia de telemetria no confirma un fallo. No reenviar alertas ni repetir cobros sin conciliacion.")
    return m

def deliver(i,smtp,call=api):
    ident=i["id"]
    vigente=call("incidencias_operativas_tappad","select=id&id=eq."+str(ident)+"&recuperado_en=is.null&estado_gestion=neq.resuelta")
    if not vigente: return False
    reserved=call("avisos_administrativos_tappad","on_conflict=incidencia_id",{"incidencia_id":ident})
    if not reserved: return False
    try:
        refused=smtp.send_message(message(i))
        if refused: raise RuntimeError("Destinatario rechazado")
    except Exception:
        call("avisos_administrativos_tappad","incidencia_id=eq."+str(ident),{"estado":"incierto"},"PATCH")
        raise
    call("avisos_administrativos_tappad","incidencia_id=eq."+str(ident),{"estado":"enviado","enviado_en":datetime.now(timezone.utc).isoformat()},"PATCH")
    return True

def main():
    if os.environ["SMTP_USER"].strip().lower()!=DEST: raise RuntimeError("Remitente no autorizado")
    # Buscar pendientes sin volver a enviar reservas previas, incluso inciertas.
    pending=api("incidencias_operativas_tappad","select=id,componente,tipo,detalle,detectado_en,avisos_administrativos_tappad()&avisos_administrativos_tappad=is.null&recuperado_en=is.null&estado_gestion=neq.resuelta&order=id.asc&limit=20")
    if not pending: print("Sin avisos pendientes");return
    with smtplib.SMTP_SSL("smtp.gmail.com",465,timeout=25,context=ssl.create_default_context()) as smtp:
        smtp.login(DEST,os.environ["SMTP_APP_PASSWORD"])
        for i in pending:
            if deliver(i,smtp): print("Aviso administrativo aceptado por SMTP:",i["id"])

if __name__=="__main__":
    try: main()
    except Exception: raise SystemExit("Avisos administrativos: revisar ejecucion y reservas; no reenviar automaticamente")
