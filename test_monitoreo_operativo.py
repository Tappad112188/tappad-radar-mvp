import unittest
from datetime import datetime
from supervisar_incidencias_operativas import detect,Z
from enviar_avisos_administrativos import deliver,message,DEST
class Tests(unittest.TestCase):
    def test_window(self):
        self.assertFalse(detect([],datetime(2026,12,1,18,30,tzinfo=Z)))
        r=detect([],datetime(2026,12,1,19,1,tzinfo=Z))
        self.assertEqual(len(r),3)
        self.assertEqual(len({x["clave"] for x in r}),3)
    def test_technical_excluded(self):
        row=dict(componente="SECOP Coahuila",referencia="prueba-tecnica:x",estado="exitoso",registrado_en="2026-12-01T18:20:00-06:00")
        self.assertEqual(detect([row],datetime(2026,12,1,19,1,tzinfo=Z)),detect([],datetime(2026,12,1,19,1,tzinfo=Z)))
    def test_delivery(self):
        i=dict(id=1,componente="SECOP Coahuila",tipo="fallido",detalle="Prueba",detectado_en="2026-12-01T00:00:00Z")
        records={}
        class SMTP:
            n=0
            def send_message(self,m):
                self.n+=1
                assert m["To"]==DEST
                return {}
        def call(table,q,body=None,method=None):
            if table=='incidencias_operativas_tappad': return [i]
            if method=="PATCH": records.update(body);return [records]
            if records:return []
            records.update(body);return [records]
        smtp=SMTP()
        self.assertTrue(deliver(i,smtp,call))
        self.assertFalse(deliver(i,smtp,call))
        self.assertEqual(smtp.n,1)
        self.assertEqual(records["estado"],"enviado")
    def test_recovered(self):
        def call(table,q,body=None,method=None):
            self.assertEqual(table,"incidencias_operativas_tappad")
            self.assertIn("recuperado_en=is.null",q)
            self.assertIn("estado_gestion=neq.resuelta",q)
            return []
        self.assertFalse(deliver({"id":1},None,call))
if __name__=="__main__": unittest.main()
