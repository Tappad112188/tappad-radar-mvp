import unittest, os, io, json
from unittest.mock import patch
from datetime import datetime, timezone, timedelta
from contextlib import redirect_stdout
from urllib.parse import urlsplit
import avisos_renovacion_tappad as a

class Avisos(unittest.TestCase):
    def test_envio_y_deduplicacion(self):
        now=datetime.now(timezone.utc)
        remote=dict(id="sub",collector_id="123",external_reference="ref",status="authorized",next_payment_date=(now+timedelta(days=7)).isoformat(),auto_recurring=dict(transaction_amount=449,currency_id="MXN",frequency_type="months",frequency=1))
        sub=dict(id=1,cliente_id=1,plan_id=1,referencia_externa="sub",renovacion_cancelada_en=None)
        saved=[]; sent=[]
        def http(url,headers,method="GET",data=None):
            t=urlsplit(url).path.split("/")[-1]
            if t=="me": return dict(id="123",site_id="MLM",tags=[])
            if t=="sub": return remote
            if t=="suscripciones_tappad": return [sub]
            if t=="pagos_tappad": return [dict(id=1)]
            if t=="mercadopago_intentos_contratacion_tappad": return [dict(idempotency_key="ref")]
            if t=="clientes": return [dict(correo="ci@example.invalid")]
            if t=="planes_tappad": return [dict(precio_mxn=449,periodicidad="mensual")]
            if t=="avisos_renovacion_tappad":
                if method=="POST": saved.append(dict(id=1,estado="reservado")); return saved
                if method=="PATCH":
                    if saved and ("estado=eq.reservado" not in url or saved[0]["estado"]=="reservado"): saved[0].update(data)
                    return None
                return saved
            raise AssertionError(url)
        class SMTP:
            def send_message(self,msg): sent.append(msg); return {}
            def close(self): pass
        env=dict(TAPPAD_SUPABASE_URL="https://mock.invalid",TAPPAD_SUPABASE_SERVICE_ROLE_KEY="fake",TAPPAD_MERCADOPAGO_PROD_ACCESS_TOKEN="fake",TAPPAD_MERCADOPAGO_SELLER_ID="123",SMTP_USER="sender@example.invalid")
        with patch.dict(os.environ,env),patch.object(a,"http",http),patch.object(a,"conectar_seguro",return_value=SMTP()),redirect_stdout(io.StringIO()):
            a.main(True); a.main(True)
        self.assertEqual(len(sent),1)
        self.assertEqual(saved[0]["estado"],"enviado")
        self.assertIn("$449.00 MXN",sent[0].get_content())
        self.assertIn("cancelar",sent[0].get_content())
        self.assertEqual(a.due_days(remote["next_payment_date"],now),7)
if __name__=="__main__": unittest.main()
