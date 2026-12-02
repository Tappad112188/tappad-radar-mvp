"""Avisos de renovación: por defecto solo lectura. Nunca realiza cobros."""
import os, json, smtplib, ssl, argparse
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
from urllib.request import Request, urlopen
from urllib.parse import urlencode, quote
from email.message import EmailMessage
from decimal import Decimal
from smtp_recuperacion import conectar_seguro

def http(url, headers, method="GET", data=None):
    req=Request(url, headers=headers, method=method, data=None if data is None else json.dumps(data).encode())
    with urlopen(req, timeout=20) as r:
        raw=r.read()
        return json.loads(raw) if raw else None

def date(value):
    d=datetime.fromisoformat(value.replace("Z","+00:00"))
    if d.tzinfo is None: raise ValueError("fecha sin zona")
    return d

def due_days(value, now):
    tz=ZoneInfo("America/Monterrey")
    return (date(value).astimezone(tz).date()-now.astimezone(tz).date()).days

def eligible(remote, sub, attempt, seller, now):
    if str(remote.get("id"))!=sub["referencia_externa"] or str(remote.get("collector_id"))!=seller or remote.get("external_reference")!=attempt["idempotency_key"]:
        raise ValueError("identidad no verificada")
    if remote.get("status")!="authorized" or sub.get("renovacion_cancelada_en"): return False
    if not remote.get("next_payment_date"): raise ValueError("fecha no disponible")
    return 0<=due_days(remote["next_payment_date"],now)<=7 and date(remote["next_payment_date"])>now

def main(apply=False):
    base=os.environ["TAPPAD_SUPABASE_URL"].rstrip("/")+"/rest/v1/"
    key=os.environ["TAPPAD_SUPABASE_SERVICE_ROLE_KEY"]
    token=os.environ["TAPPAD_MERCADOPAGO_PROD_ACCESS_TOKEN"]
    seller=os.environ["TAPPAD_MERCADOPAGO_SELLER_ID"]
    headers={"apikey":key,"Authorization":"Bearer "+key,"Content-Type":"application/json"}
    def db(table, params, method="GET", data=None, prefer=None):
        return http(base+table+"?"+urlencode(params),dict(headers,**({"Prefer":prefer} if prefer else {})),method,data)
    def mp(path): return http("https://api.mercadopago.com"+path,{"Authorization":"Bearer "+token})
    me=mp("/users/me")
    if str(me.get("id"))!=seller or me.get("site_id")!="MLM" or "test_user" in (me.get("tags") or []): raise ValueError("vendedor invalido")
    now=datetime.now(timezone.utc)
    totals=dict(candidatas=0,enviadas=0,duplicadas=0,tardias=0,errores=0)
    if apply:
        db("avisos_renovacion_tappad",{"estado":"eq.reservado","reservado_en":"lt."+(now-timedelta(hours=2)).isoformat()},"PATCH",{"estado":"incierto"})
    offset=0
    while True:
        rows=db("suscripciones_tappad",{"select":"id,cliente_id,plan_id,referencia_externa,renovacion_cancelada_en,fin_periodo","proveedor_cobro":"eq.mercadopago_produccion","estado":"eq.activa","renovacion_cancelada_en":"is.null","fin_periodo":"gt."+now.isoformat(),"order":"id.asc","limit":100,"offset":offset})
        for sub in rows:
            try:
                sid=sub["id"]
                payments=db("pagos_tappad",{"select":"id","suscripcion_id":"eq."+str(sid),"estado":"eq.pagado","proveedor_cobro":"eq.mercadopago_produccion","limit":1})
                if not payments: continue
                attempts=db("mercadopago_intentos_contratacion_tappad",{"select":"idempotency_key","suscripcion_id":"eq."+str(sid),"entorno":"eq.produccion","estado":"eq.creado","mercadopago_preapproval_id":"eq."+sub["referencia_externa"],"limit":2})
                if len(attempts)!=1: raise ValueError("vinculo invalido")
                remote=mp("/preapproval/"+quote(sub["referencia_externa"],safe=""))
                if not eligible(remote,sub,attempts[0],seller,now): continue
                clients=db("clientes",{"select":"correo","id":"eq."+str(sub["cliente_id"]),"limit":1})
                plans=db("planes_tappad",{"select":"precio_mxn,periodicidad","id":"eq."+str(sub["plan_id"]),"limit":1})
                if len(clients)!=1 or len(plans)!=1: raise ValueError("datos incompletos")
                email=clients[0]["correo"]
                plan=plans[0]
                recurring=remote.get("auto_recurring") or {}
                amount=Decimal(str(recurring["transaction_amount"]))
                if amount!=Decimal(str(plan["precio_mxn"])) or recurring.get("currency_id")!="MXN" or not email or any(c in email for c in "\r\n") or "@" not in email: raise ValueError("importe o correo invalido")
                if recurring.get("frequency_type")!="months" or recurring.get("frequency")!={"mensual":1,"anual":12}.get(plan["periodicidad"]): raise ValueError("periodicidad invalida")
                when=date(remote["next_payment_date"]).astimezone(timezone.utc).isoformat()
                totals["candidatas"]+=1
                existing=db("avisos_renovacion_tappad",{"select":"estado","suscripcion_id":"eq."+str(sid),"fecha_cobro":"eq."+when,"limit":1})
                if existing:
                    totals["duplicadas"]+=1
                    if existing[0]["estado"]!="enviado": totals["errores"]+=1
                    continue
                if due_days(when,now)<5: totals["tardias"]+=1
                if not apply: continue
                fresh=db("suscripciones_tappad",{"select":"renovacion_cancelada_en","id":"eq."+str(sid),"estado":"eq.activa","limit":1})
                if len(fresh)!=1 or fresh[0]["renovacion_cancelada_en"]: continue
                again=mp("/preapproval/"+quote(sub["referencia_externa"],safe=""))
                if not eligible(again,sub,attempts[0],seller,datetime.now(timezone.utc)) or date(again["next_payment_date"])!=date(when) or again.get("auto_recurring")!=remote.get("auto_recurring"): continue
                msg=EmailMessage()
                msg["From"]=os.environ["SMTP_USER"];msg["To"]=email
                msg["Subject"]="TAPPAD Radar | Aviso de próxima renovación"
                local=date(when).astimezone(ZoneInfo("America/Monterrey"))
                msg.set_content(f"Tu suscripción TAPPAD Radar tiene un próximo cobro programado por Mercado Pago para el {local:%d/%m/%Y}, por ${amount:.2f} MXN ({plan['periodicidad']}).\n\nPuedes cancelar la renovación desde https://tappad112188.github.io/tappad-radar-mvp/portal/ o solicitar asistencia en tappadcons@gmail.com. La cancelación no elimina la vigencia ya pagada. Este aviso no constituye un cobro.\n")
                smtp=conectar_seguro(lambda: smtplib.SMTP_SSL("smtp.gmail.com",465,context=ssl.create_default_context(),timeout=20),lambda s:s.login(os.environ["SMTP_USER"],os.environ["SMTP_APP_PASSWORD"]))
                try:
                    reserved=db("avisos_renovacion_tappad",{"on_conflict":"suscripcion_id,fecha_cobro"},"POST",{"suscripcion_id":sid,"fecha_cobro":when,"estado":"reservado"},"resolution=ignore-duplicates,return=representation")
                    if not reserved: totals["duplicadas"]+=1; continue
                    ident=reserved[0]["id"]
                    try:
                        if smtp.send_message(msg): raise RuntimeError("destinatario rechazado")
                    except Exception:
                        db("avisos_renovacion_tappad",{"id":"eq."+str(ident),"estado":"eq.reservado"},"PATCH",{"estado":"incierto"})
                        raise
                finally:
                    smtp.close()
                db("avisos_renovacion_tappad",{"id":"eq."+str(ident),"estado":"eq.reservado"},"PATCH",{"estado":"enviado","enviado_en":datetime.now(timezone.utc).isoformat()})
                totals["enviadas"]+=1
            except Exception:
                totals["errores"]+=1
        if len(rows)<100: break
        offset+=100
    print(json.dumps(totals))
    if totals["errores"] or totals["tardias"]: raise SystemExit(1)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--aplicar",action="store_true")
    main(p.parse_args().aplicar)
