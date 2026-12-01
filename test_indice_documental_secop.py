import unittest, tempfile, json
from pathlib import Path
from indice_documental_secop import guardar_lote, leer
from documentos_entrega_secop import seleccionar
import hashlib

class TestIndice(unittest.TestCase):
    def test_persistencia_y_bloqueo(self):
        with tempfile.TemporaryDirectory() as t:
            base=Path(t)
            carpeta=base/"A"
            carpeta.mkdir()
            contenido=b"bases de prueba"
            (carpeta/"BASES.pdf").write_bytes(contenido)
            f={"codigo":"A","referencia":"REF-A","documentos":[{"nombre":"BASES.pdf","sha256":hashlib.sha256(contenido).hexdigest()}],"calendario":{"apertura":{"fuente":"BASES.pdf pagina 1"}}}
            v={"codigo":"A","referencia":"REF-A","estado":"APTO_PRELIMINAR","fechas":{"limite_presentacion_propuestas":"2027-01-01T10:00"}}
            def lote(fecha,fs,vs):
                guardar_lote(base,{"fecha_consulta":fecha,"fichas":fs},{"fecha_consulta":fecha,"resultados":vs})
            lote("2026-11-01",[f],[v])
            lote("2026-11-02",[],[])
            p={"numero_procedimiento":"REF-A","fecha_apertura":"2027-01-01T10:00"}
            self.assertEqual(seleccionar(base,p),[("BASES.pdf",contenido)])
            (carpeta/"BASES.pdf").write_bytes(b"alterado")
            self.assertEqual(seleccionar(base,p),[])
            (carpeta/"BASES.pdf").write_bytes(contenido)
            lote("2026-11-03",[f],[dict(v,estado="BLOQUEADO")])
            lote("2026-11-01",[f],[v])
            self.assertEqual(seleccionar(base,p),[])
            self.assertEqual(leer(base)["ref-a"]["validacion"]["estado"],"BLOQUEADO")

if __name__=="__main__":unittest.main()
