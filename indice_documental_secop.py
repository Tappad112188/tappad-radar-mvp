"""Indice persistente de evidencia SECOP. No almacena copias de bases."""
import json, os, tempfile
from pathlib import Path

NOMBRE = "indice_documental_secop.json"

def clave(ref):
    return str(ref or "").strip().casefold()

def leer(base):
    ruta = Path(base)/NOMBRE
    if not ruta.exists():
        return {}
    datos = json.loads(ruta.read_text(encoding="utf-8"))
    if datos.get("version") != 1 or not isinstance(datos.get("expedientes"), dict):
        raise ValueError("Indice documental invalido")
    return datos["expedientes"]

def guardar_lote(base, fichas, validacion):
    if not fichas.get("fecha_consulta") or fichas["fecha_consulta"] != validacion.get("fecha_consulta"):
        raise ValueError("Lotes documentales inconsistentes")
    base = Path(base)
    indice = leer(base)
    for v in validacion["resultados"]:
        ref = clave(v.get("referencia"))
        if not ref:
            continue
        fs = [f for f in fichas["fichas"] if clave(f.get("referencia")) == ref and f.get("codigo") == v.get("codigo")]
        vs = [x for x in validacion["resultados"] if clave(x.get("referencia")) == ref]
        anterior = indice.get(ref, {})
        fecha = fichas["fecha_consulta"]
        if anterior.get("fecha_consulta", "") > fecha:
            continue
        indice[ref] = {"fecha_consulta": fecha, "ficha": fs[0] if len(fs)==1 and len(vs)==1 else {}, "validacion": v if len(fs)==1 and len(vs)==1 else {"estado":"BLOQUEADO"}}
    fd, nombre = tempfile.mkstemp(dir=base, prefix=".indice_", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump({"version":1,"expedientes":indice},f,ensure_ascii=False,indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(nombre,base/NOMBRE)
    finally:
        if os.path.exists(nombre):
            os.unlink(nombre)
    return len(indice)
