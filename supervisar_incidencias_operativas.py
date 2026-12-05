import os,json,urllib.request
from datetime import datetime,timedelta,timezone
from zoneinfo import ZoneInfo

Z=ZoneInfo("America/Monterrey")
COMPONENTS=("ComprasMX","SECOP Coahuila","Conciliador Mercado Pago","Renovaciones")
# No atribuir fallos a periodos anteriores a la instalacion.
START=datetime(2026,12,1,18,tzinfo=Z)

def date(s): return datetime.fromisoformat(s.replace("Z","+00:00"))
def detect(rows,now):
    now=now.astimezone(Z)
    result=[]
    def add(c,k,t,d): result.append(dict(componente=c,clave=k,tipo=t,detalle=d))
    for c in COMPONENTS:
        events=[r for r in rows if r["componente"]==c and not r["referencia"].startswith("prueba-tecnica:")]
        groups={}
        for r in events: groups.setdefault(r["referencia"],[]).append(r)
        for ref,group in groups.items():
            last=max(group,key=lambda r:date(r["registrado_en"]))
            state=last["estado"]
            if state in ("fallido","cancelado"):
                add(c,c+":"+ref+":"+state,state,"Resultado reportado por el proceso")
            elif state=="iniciado" and now-date(last["registrado_en"])>=timedelta(minutes=60):
                add(c,c+":"+ref+":inconcluso","inconcluso","Inicio sin resultado final despues de 60 minutos")
        if c=="Conciliador Mercado Pago":
            if now>=START+timedelta(minutes=45) and not any(date(r["registrado_en"])>=now-timedelta(minutes=45) for r in events):
                # Una incidencia por episodio de silencio, no por consulta.
                anchor=max((r["registrado_en"] for r in events),default="inicio")
                add(c,c+":silencio:"+anchor,"sin_telemetria","Sin resultado registrado en los ultimos 45 minutos")
        elif c=="Renovaciones":
            for day in (now.date()-timedelta(days=1),now.date()):
                slot=datetime.combine(day,datetime.min.time(),Z).replace(hour=8,minute=35)
                end=slot+timedelta(hours=4)
                if slot<datetime(2026,12,2,8,35,tzinfo=Z) or end>now: continue
                if not any(slot<=date(r["registrado_en"])<=end for r in events):
                    add(c,c+":horario:"+slot.isoformat(),"sin_telemetria","Sin resultado diario de renovaciones")
        else:
            for day in (now.date()-timedelta(days=1),now.date()):
                for hour in (8,13,18):
                    slot=datetime.combine(day,datetime.min.time(),Z).replace(hour=hour)
                    end=slot+timedelta(minutes=180 if c=='ComprasMX' else 60)
                    if slot<START or end>now: continue
                    if not any(slot<=date(r["registrado_en"])<=end for r in events):
                        add(c,c+":horario:"+slot.isoformat(),"sin_telemetria","Sin evento en ventana programada "+slot.isoformat())
    return result

def request(table,query="",body=None):
    key=os.environ["SUPABASE_ADMIN_KEY"]
    headers={"apikey":key,"Authorization":"Bearer "+key,"Content-Type":"application/json","Prefer":"resolution=ignore-duplicates,return=representation"}
    req=urllib.request.Request(os.environ["SUPABASE_URL"].rstrip("/")+"/rest/v1/"+table+"?"+query,headers=headers,data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(req,timeout=20) as r: return json.load(r)

def main():
    now=datetime.now(timezone.utc)
    rows=[]
    for offset in range(0,10000,500):
        batch=request("ejecuciones_operativas_tappad","select=componente,referencia,estado,registrado_en&referencia=not.like.prueba-tecnica:*&registrado_en=gte."+ (now-timedelta(days=3)).strftime("%Y-%m-%dT%H:%M:%SZ")+"&order=id.asc&limit=500&offset="+str(offset))
        rows.extend(batch)
        if len(batch)<500: break
    else: raise RuntimeError("Limite de lectura")
    incidents=detect(rows,now)
    if incidents:
        new=request("incidencias_operativas_tappad","on_conflict=clave",incidents)
        for item in new: print("INCIDENCIA NUEVA:",item["componente"],item["tipo"],item["detalle"])
        print("Nuevas incidencias:",len(new))
    else: print("Sin incidencias detectadas")

if __name__=="__main__":
    try: main()
    except Exception: raise SystemExit("Supervisor sin acceso confirmado a la bitacora")
