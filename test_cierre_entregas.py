import unittest, tempfile, json, hashlib
from pathlib import Path
from unittest.mock import Mock
from conciliacion_entregas import confirmar_aceptacion
from documentos_entrega_secop import seleccionar

class Conciliacion(unittest.TestCase):
    def test_transitorio(self):
        a=Mock(side_effect=[TimeoutError(),None])
        confirmar_aceptacion(a,Mock(return_value=[]),1,2,Mock())
        self.assertEqual(a.call_count,2)
    def test_respuesta_perdida(self):
        a=Mock(side_effect=TimeoutError())
        confirmar_aceptacion(a,Mock(return_value=[{"estado":"enviado","enviado_en":"2026-11-30"}]),1,2,Mock())
        self.assertEqual(a.call_count,1)
    def test_persistente(self):
        a=Mock(side_effect=TimeoutError())
        with self.assertRaisesRegex(RuntimeError,"NO reenviar"):
            confirmar_aceptacion(a,Mock(side_effect=TimeoutError()),1,2,Mock())
        self.assertEqual(a.call_count,3)

class Documentos(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base=Path(self.tmp.name)
        (self.base/"ABC").mkdir()
        self.archivo=self.base/"ABC"/"BASES.pdf"
        self.archivo.write_bytes(b"bases prueba")
        self.l={"numero_procedimiento":"REF","fecha_apertura":"2026-12-08T13:30:00"}
        self.f={"codigo":"ABC","referencia":"REF","calendario":{"apertura":{"fuente":"BASES.pdf PAGINA 1"}},"documentos":[{"nombre":"BASES.pdf","sha256":hashlib.sha256(b"bases prueba").hexdigest()}]}
        self.v={"codigo":"ABC","referencia":"REF","estado":"APTO_PRELIMINAR","fechas":{"limite_presentacion_propuestas":"2026-12-08T13:30"}}
        self.guardar()
    def guardar(self):
        (self.base/"fichas_comerciales_secop.json").write_text(json.dumps({"fecha_consulta":"2026-11-30","fichas":[self.f]}))
        (self.base/"validacion_automatica_secop.json").write_text(json.dumps({"fecha_consulta":"2026-11-30","resultados":[self.v]}))
    def test_correcto(self):
        self.assertEqual(seleccionar(self.base,self.l),[("BASES.pdf",b"bases prueba")])
    def test_hash(self):
        self.archivo.write_bytes(b"modificado")
        self.assertEqual(seleccionar(self.base,self.l),[])
    def test_otra_referencia(self):
        self.l["numero_procedimiento"]="OTRO"
        self.assertEqual(seleccionar(self.base,self.l),[])
    def test_fecha(self):
        self.l["fecha_apertura"]="2026-12-09T13:30:00"
        self.assertEqual(seleccionar(self.base,self.l),[])
    def test_bloqueado(self):
        self.v["estado"]="BLOQUEADO"
        self.guardar()
        self.assertEqual(seleccionar(self.base,self.l),[])
    def test_ambiguo(self):
        self.f["documentos"]*=2
        self.guardar()
        self.assertEqual(seleccionar(self.base,self.l),[])
    def test_tamano(self):
        with self.archivo.open("wb") as f:f.truncate(19*1024*1024)
        self.assertEqual(seleccionar(self.base,self.l),[])
