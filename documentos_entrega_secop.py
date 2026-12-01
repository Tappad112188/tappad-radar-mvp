import json, hashlib, re
from pathlib import Path

PORTAL="https://www.sefincoahuila.gob.mx/sistemas/Secop/Convocatoria"
MAX_BYTES=18*1024*1024

def seleccionar(base, procedimiento):
    base=Path(base).resolve()
    try:
        from indice_documental_secop import leer, clave
        entrada=leer(base).get(clave(procedimiento["numero_procedimiento"]))
        if entrada is not None:
            if entrada["validacion"].get("estado")!="APTO_PRELIMINAR":return []
            fichas={"fecha_consulta":entrada["fecha_consulta"],"fichas":[entrada["ficha"]]}
            validacion={"fecha_consulta":entrada["fecha_consulta"],"resultados":[entrada["validacion"]]}
        else:
            fichas=json.loads((base/"fichas_comerciales_secop.json").read_text(encoding="utf-8-sig"))
            validacion=json.loads((base/"validacion_automatica_secop.json").read_text(encoding="utf-8-sig"))
        if fichas.get("fecha_consulta")!=validacion.get("fecha_consulta"):
            return []
        ref=str(procedimiento["numero_procedimiento"]).strip().casefold()
        fs=[f for f in fichas["fichas"] if str(f.get("referencia","")).strip().casefold()==ref]
        if len(fs)!=1:return []
        f=fs[0]
        vs=[v for v in validacion["resultados"] if v.get("codigo")==f.get("codigo") and str(v.get("referencia","")).strip().casefold()==ref and v.get("estado")=="APTO_PRELIMINAR"]
        if len(vs)!=1:return []
        if str(procedimiento.get("fecha_apertura",""))[:16]!=vs[0]["fechas"]["limite_presentacion_propuestas"][:16]:return []
        codigo=re.sub(r"[^A-Za-z0-9._-]+","_",str(f["codigo"])).strip("._")[:110]
        carpeta=(base/codigo).resolve()
        if carpeta.parent!=base:return []
        fuentes=[str(x.get("fuente","")) for x in f["calendario"].values() if isinstance(x,dict)]
        candidatos=[]
        for d in f["documentos"]:
            nombre=str(d.get("nombre",""))
            if d.get("error") or d.get("archivo_origen") or not nombre or "/" in nombre or chr(92) in nombre:continue
            if Path(nombre).suffix.lower() not in (".pdf",".doc",".docx"):continue
            if not any(nombre in fuente and "BASES" in fuente.upper() for fuente in fuentes):continue
            ruta=(carpeta/nombre).resolve()
            if ruta.parent!=carpeta or not ruta.is_file() or ruta.stat().st_size>MAX_BYTES:continue
            contenido=ruta.read_bytes()
            if hashlib.sha256(contenido).hexdigest()!=d.get("sha256"):continue
            candidatos.append((nombre,contenido))
        if len(candidatos)!=1:return []
        return candidatos
    except (OSError,ValueError,KeyError,TypeError):
        return []
