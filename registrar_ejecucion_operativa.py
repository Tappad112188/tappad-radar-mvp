"""Registro operativo sin imprimir credenciales ni modificar datos comerciales."""
import argparse
import json
import os
import urllib.request
import urllib.error

def registrar(componente, referencia, estado):
    base=os.environ["SUPABASE_URL"].rstrip("/")
    key=os.environ["SUPABASE_ADMIN_KEY"]
    body=json.dumps(dict(componente=componente,referencia=referencia,estado=estado)).encode()
    req=urllib.request.Request(base+"/rest/v1/ejecuciones_operativas_tappad?on_conflict=componente,referencia,estado",data=body,headers={"apikey":key,"Authorization":"Bearer "+key,"Content-Type":"application/json","Prefer":"resolution=ignore-duplicates,return=minimal"},method="POST")
    try:
        with urllib.request.urlopen(req,timeout=15) as r:
            if r.status not in (200,201,204): raise RuntimeError("Registro no confirmado")
    except urllib.error.HTTPError as e:
        raise RuntimeError("Registro operativo HTTP "+str(e.code)) from None

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("componente",choices=["ComprasMX","SECOP Coahuila","Conciliador Mercado Pago"])
    p.add_argument("referencia")
    p.add_argument("estado",choices=["iniciado","exitoso","fallido","cancelado"])
    a=p.parse_args()
    try:
        registrar(a.componente,a.referencia,a.estado)
        print("Evento operativo registrado")
    except Exception:
        raise SystemExit("No fue posible registrar evento operativo")
