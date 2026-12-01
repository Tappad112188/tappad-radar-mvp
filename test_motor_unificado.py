import unittest
from motor_coincidencias import coincide_termino, evaluar_licitacion, evaluar_secop
from motor_alertas_secop import coincidencias_secop

class MotorUnificado(unittest.TestCase):
    def test_equivalencias(self):
        for clave, texto in [
            ("medicamento","Adquisición de medicamentos"),
            ("material de curación","Materiales de curación"),
            ("computadoras","Ordenadores"),
            ("aire acondicionado","Aire-acondicionado"),
            ("mobiliario de oficina","Mobiliario para oficina"),
            ("pavimentación","PAVIMENTACION"),
        ]:
            with self.subTest(clave=clave):
                self.assertTrue(coincide_termino(clave,texto))
    def test_negativos(self):
        for clave,texto in [("material","material diverso"),("oficina","oficinistas"),("construcción","medicamentos"),("equipo","equipos"),("de","de")]:
            with self.subTest(clave=clave):
                self.assertFalse(coincide_termino(clave,texto))
    def test_fuentes(self):
        p={"id":1,"palabras_clave":"medicamento; impresoras\nlimpieza"}
        l={"id":2,"fuente":"SECOP Coahuila","descripcion":"Medicamentos"}
        c=[{"estado":"Coahuila"}]
        self.assertEqual(evaluar_licitacion(p,{**l,"entidad_federativa":"Coahuila"},c)["terminos"], evaluar_secop(p,l,c)["terminos"])
        self.assertEqual(coincidencias_secop(p,l,{1:c},{}),["medicamento"])
        self.assertEqual(coincidencias_secop(p,l,{1:[{"estado":"Nuevo León"}]},{}),[])
        self.assertEqual(coincidencias_secop(p,l,{},{}),[])
    def test_catalogos(self):
        p={"id":1,"palabras_clave":""}
        l={"id":2,"fuente":"SECOP Coahuila","descripcion":"Materiales de curación"}
        c={1:[{"estado":"Coahuila"}]}
        for origen in ("SAT","CUCOP"):
            pref={"origen":origen,"clave":"TEST","descripcion":"Material de curación","activo":True}
            self.assertEqual(coincidencias_secop(p,l,c,{1:[pref]}),["Material de curación"])
            self.assertEqual(coincidencias_secop(p,l,c,{1:[{**pref,"activo":False}]}),[])
