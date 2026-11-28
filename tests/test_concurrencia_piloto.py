import os, unittest, json, threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import psycopg

DSN=os.getenv("TAPPAD_TEST_POSTGRES_DSN")
ROOT=Path(__file__).resolve().parents[1]/"docs"

@unittest.skipUnless(DSN,"PostgreSQL aislado requerido")
class ConcurrenciaPiloto(unittest.TestCase):
    def test_registro_y_activacion_simultaneos(self):
        with psycopg.connect(DSN) as c:
            self.assertEqual(c.execute("select current_database()").fetchone()[0],"tappad_ci_pruebas")
            for role in ("anon","authenticated","service_role","tappad_activador_privado","tappad_login_activacion"):
                c.execute("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='"+role+"') THEN CREATE ROLE "+role+" NOLOGIN; END IF; END $$")
            c.execute("GRANT tappad_activador_privado TO tappad_login_activacion")
            c.execute("""CREATE SCHEMA tappad_internal;
            CREATE TABLE public.planes_tappad(id bigint primary key, activo boolean, periodicidad text, precio_mxn numeric);
            CREATE TABLE public.suscripciones_tappad(id bigint primary key, cliente_id bigint, plan_id bigint, proveedor_cobro text, referencia_externa text, estado text, fin_periodo timestamptz, actualizado_en timestamptz);
            CREATE TABLE public.pagos_tappad(id bigint generated always as identity primary key, suscripcion_id bigint, proveedor_cobro text, referencia_externa text, estado text, monto_mxn numeric, fecha_pago timestamptz, unique(proveedor_cobro,referencia_externa));
            CREATE TABLE public.acceso_comercial_tappad(cliente_id bigint primary key, suscripcion_id bigint, estado text, origen text, habilitado_desde timestamptz, vigente_hasta timestamptz, ultima_verificacion timestamptz, actualizado_en timestamptz);
            CREATE TABLE public.activaciones_comerciales_tappad(id bigint generated always as identity primary key, cliente_id bigint, suscripcion_id bigint, pago_id bigint unique, periodo_inicio timestamptz, periodo_fin timestamptz, estado text, evidencia_proveedor jsonb);
            INSERT INTO public.planes_tappad VALUES(1,false,'mensual',449);
            INSERT INTO public.suscripciones_tappad VALUES(5,4,1,'mercadopago_produccion','dbc554730f1141a48cf73881a4e9eb96','pendiente',null,null);""")
            for table in ("planes","suscripciones","pagos","acceso_comercial","activaciones_comerciales"):
                name=table+"_tappad"
                c.execute("ALTER TABLE public."+name+" ENABLE ROW LEVEL SECURITY")
                if table!="activaciones_comerciales":
                    c.execute("GRANT SELECT ON public."+name+" TO tappad_activador_privado")
                    c.execute("CREATE POLICY lectura ON public."+name+" FOR SELECT TO tappad_activador_privado USING (true)")
            c.execute((ROOT/"sql_migracion_activacion_invoker_PENDIENTE_VALIDACION.sql").read_text())
            c.execute((ROOT/"sql_activacion_exclusiva_piloto.sql").read_text())
            c.commit()
            c.execute((ROOT/"sql_registro_pago_piloto.sql").read_text())
            c.execute("ALTER TABLE public.pagos_tappad ADD CONSTRAINT pagos_tappad_estado_check CHECK (estado IN ('pendiente','pagado','fallido','reembolsado','cancelado'))")
            c.execute((ROOT/"sql_conciliacion_reversion_mercadopago_borrador.sql").read_text())
            c.commit()
            c.execute((ROOT/"sql_preparacion_reversion_privada_NO_APLICAR.sql").read_text())
            fecha,fin=c.execute("SELECT now()-interval '1 minute',now()-interval '1 minute'+interval '1 month'").fetchone()
        def carrera(fn):
            barrier=threading.Barrier(2)
            def worker():
                with psycopg.connect(DSN) as c:
                    c.execute("SET SESSION AUTHORIZATION tappad_login_activacion")
                    c.execute("SET LOCAL ROLE tappad_activador_privado")
                    c.execute("SET LOCAL statement_timeout='10s'")
                    barrier.wait(timeout=10)
                    return fn(c)
            with ThreadPoolExecutor(max_workers=2) as pool:
                fs=[pool.submit(worker) for _ in range(2)]
                return [f.result(timeout=20) for f in fs]
        ids=carrera(lambda c:c.execute("SELECT tappad_internal.registrar_pago_piloto(%s,%s)",("123456789",fecha)).fetchone()[0])
        self.assertEqual(ids[0],ids[1])
        ev=json.dumps(dict(verificacion_remota="confirmada",entorno="produccion",seller_id="11",payment_id="123456789",preapproval_id="dbc554730f1141a48cf73881a4e9eb96"))
        results=carrera(lambda c:c.execute("SELECT tappad_internal.tappad_aplicar_activacion_comercial(4,5,%s,%s,%s,%s::jsonb)",(ids[0],fecha,fin,ev)).fetchone()[0])
        self.assertEqual(sorted(results),[False,True])
        with psycopg.connect(DSN) as c:
            self.assertEqual(c.execute("SELECT count(*) FROM public.pagos_tappad").fetchone()[0],1)
            self.assertEqual(c.execute("SELECT count(*) FROM public.activaciones_comerciales_tappad").fetchone()[0],1)
            self.assertEqual(c.execute("SELECT estado,vigente_hasta FROM public.acceso_comercial_tappad WHERE cliente_id=4").fetchone(),("habilitado",fin))

        # Evaluar la misma compuerta usada por ambos motores sobre filas reales.
        from unittest.mock import patch
        from entregar_alertas_secop import acceso_comercial_vigente
        import entregar_alertas_secop as entrega
        def elegible():
            def api(metodo, tabla, params=None, datos=None):
                self.assertEqual(metodo,"GET")
                self.assertIn(tabla,("acceso_comercial_tappad","suscripciones_tappad","activaciones_comerciales_tappad","pagos_tappad"))
                from psycopg.rows import dict_row
                with psycopg.connect(DSN,row_factory=dict_row) as c:
                    rows=c.execute("SELECT * FROM public."+tabla).fetchall()
                for k,v in (params or {}).items():
                    if v.startswith("eq."):
                        rows=[r for r in rows if str(r.get(k))==v[3:]]
                return rows
            with patch.object(entrega,"api",api),patch.dict(os.environ,{"TAPPAD_PROVEEDORES_COMERCIALES":"mercadopago_produccion"}):
                return acceso_comercial_vigente(4,fecha)
        self.assertTrue(elegible())
        # Ejecutar las funciones reales bajo roles privados distintos.
        # Forzar ambos ordenes de adquisicion del lock de suscripcion.
        for remoto,estado in (("refunded","reembolsado"),("charged_back","contracargo")):
            for primero in ("activacion","reversion"):
                with self.subTest(remoto=remoto,primero=primero):
                    with psycopg.connect(DSN) as c:
                        c.execute("DELETE FROM tappad_internal.auditoria_estados_mercadopago")
                        c.execute("DELETE FROM public.activaciones_comerciales_tappad")
                        c.execute("DELETE FROM public.acceso_comercial_tappad")
                        c.execute("UPDATE public.suscripciones_tappad SET estado='pendiente',fin_periodo=NULL WHERE id=5")
                        c.execute("UPDATE public.pagos_tappad SET estado='pagado' WHERE id=%s",(ids[0],))
                    locked=threading.Event()
                    ready=threading.Event()
                    def ejecutar(tipo):
                        with psycopg.connect(DSN) as c:
                            rol="tappad_activador_privado" if tipo=="activacion" else "tappad_reversion_privada"
                            c.execute("SET LOCAL ROLE "+rol)
                            c.execute("SET LOCAL statement_timeout='10s'")
                            if tipo==primero:
                                c.execute("SELECT id FROM public.suscripciones_tappad WHERE id=5 FOR UPDATE")
                                locked.set()
                                if not ready.wait(5): raise RuntimeError("segundo worker ausente")
                            else:
                                if not locked.wait(5): raise RuntimeError("primer lock ausente")
                                ready.set()
                            if tipo=="activacion":
                                return c.execute("SELECT tappad_internal.tappad_aplicar_activacion_comercial(4,5,%s,%s,%s,%s::jsonb)",(ids[0],fecha,fin,ev)).fetchone()[0]
                            evidencia=json.loads(ev)
                            evidencia["origen"]="consulta_directa_mercadopago"
                            return c.execute("SELECT tappad_internal.conciliar_reversion_pago(%s,5,%s,%s::jsonb)",(ids[0],remoto,json.dumps(evidencia))).fetchone()[0]
                    with ThreadPoolExecutor(max_workers=2) as pool:
                        a=pool.submit(ejecutar,"activacion")
                        b=pool.submit(ejecutar,"reversion")
                        self.assertEqual(a.result(timeout=20),primero=="activacion")
                        self.assertTrue(b.result(timeout=20))
                    with psycopg.connect(DSN) as c:
                        self.assertEqual(c.execute("SELECT estado FROM public.pagos_tappad WHERE id=%s",(ids[0],)).fetchone()[0],estado)
                        self.assertEqual(c.execute("SELECT count(*) FROM tappad_internal.auditoria_estados_mercadopago").fetchone()[0],1)
                        self.assertEqual(c.execute("SELECT count(*) FROM public.acceso_comercial_tappad WHERE estado='habilitado'").fetchone()[0],0)
                        self.assertFalse(elegible())
                        self.assertEqual(c.execute("SELECT count(*) FROM public.activaciones_comerciales_tappad").fetchone()[0],int(primero=="activacion"))

        # Ciclo anual y vencimiento en PostgreSQL efimero, nunca en produccion.
        with psycopg.connect(DSN) as c:
            c.execute("DELETE FROM tappad_internal.auditoria_estados_mercadopago")
            c.execute("DELETE FROM public.activaciones_comerciales_tappad")
            c.execute("DELETE FROM public.acceso_comercial_tappad")
            c.execute("DELETE FROM public.pagos_tappad")
            c.execute("INSERT INTO public.planes_tappad VALUES(3,true,'anual',4490)")
            c.execute("UPDATE public.suscripciones_tappad SET plan_id=3,estado='pendiente',fin_periodo=NULL WHERE id=5")
            c.execute((ROOT/"sql_renovacion_desde_vencida.sql").read_text())
            c.execute("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='tappad_login_edge') THEN CREATE ROLE tappad_login_edge NOLOGIN; END IF; END $$")
            c.execute("GRANT tappad_reversion_privada TO tappad_login_edge")
            c.execute((ROOT/"sql_vencimiento_piloto.sql").read_text())
            inicio,fin=c.execute("SELECT now()-interval '1 minute',now()-interval '1 minute'+interval '1 year'").fetchone()
            pago=c.execute("INSERT INTO public.pagos_tappad(suscripcion_id,proveedor_cobro,referencia_externa,estado,monto_mxn,fecha_pago) VALUES(5,'mercadopago_produccion','987654321','pagado',4490,%s) RETURNING id",(inicio,)).fetchone()[0]
            evidencia=json.dumps(dict(verificacion_remota="confirmada",entorno="produccion",seller_id="11",payment_id="987654321",preapproval_id="dbc554730f1141a48cf73881a4e9eb96"))
            c.execute("SET LOCAL ROLE tappad_activador_privado")
            self.assertTrue(c.execute("SELECT tappad_internal.tappad_aplicar_activacion_comercial(4,5,%s,%s,%s,%s::jsonb)",(pago,inicio,fin,evidencia)).fetchone()[0])
            c.execute("RESET ROLE")
            self.assertEqual(c.execute("SELECT fin_periodo FROM public.suscripciones_tappad WHERE id=5").fetchone()[0],fin)
            c.execute("UPDATE public.suscripciones_tappad SET fin_periodo=now()-interval '1 day' WHERE id=5")
            c.execute("UPDATE public.acceso_comercial_tappad SET habilitado_desde=now()-interval '1 year',vigente_hasta=now()-interval '1 day' WHERE cliente_id=4")
        with psycopg.connect(DSN) as c:
            c.execute("SET SESSION AUTHORIZATION tappad_login_edge")
            c.execute("SET LOCAL ROLE tappad_reversion_privada")
            self.assertTrue(c.execute("SELECT tappad_internal.vencer_piloto()").fetchone()[0])
            self.assertFalse(c.execute("SELECT tappad_internal.vencer_piloto()").fetchone()[0])
        with psycopg.connect(DSN) as c:
            self.assertEqual(c.execute("SELECT estado FROM public.suscripciones_tappad WHERE id=5").fetchone()[0],"vencida")
            inicio,fin=c.execute("SELECT vigente_hasta,vigente_hasta+interval '1 year' FROM public.acceso_comercial_tappad WHERE cliente_id=4").fetchone()
            pago=c.execute("INSERT INTO public.pagos_tappad(suscripcion_id,proveedor_cobro,referencia_externa,estado,monto_mxn,fecha_pago) VALUES(5,'mercadopago_produccion','987654322','pagado',4490,now()) RETURNING id").fetchone()[0]
            evidencia=json.dumps(dict(verificacion_remota="confirmada",entorno="produccion",seller_id="11",payment_id="987654322",preapproval_id="dbc554730f1141a48cf73881a4e9eb96"))
            c.execute("SET LOCAL ROLE tappad_activador_privado")
            self.assertTrue(c.execute("SELECT tappad_internal.tappad_aplicar_activacion_comercial(4,5,%s,%s,%s,%s::jsonb)",(pago,inicio,fin,evidencia)).fetchone()[0])
            self.assertFalse(c.execute("SELECT tappad_internal.tappad_aplicar_activacion_comercial(4,5,%s,%s,%s,%s::jsonb)",(pago,inicio,fin,evidencia)).fetchone()[0])
            c.execute("RESET ROLE")
            self.assertEqual(c.execute("SELECT estado,fin_periodo FROM public.suscripciones_tappad WHERE id=5").fetchone(),("activa",fin))

        # Registro anual con RLS de prueba, sin ampliar permisos productivos.
        with psycopg.connect(DSN) as c:
            c.execute((ROOT/"sql_registro_pago_comercial.sql").read_text())
            c.execute("CREATE POLICY registro_anual_ci ON public.pagos_tappad FOR INSERT TO tappad_activador_privado WITH CHECK (suscripcion_id=5 AND monto_mxn=4490 AND estado='pagado' AND proveedor_cobro='mercadopago_produccion')")
            fecha=c.execute("SELECT now()-interval '1 second'").fetchone()[0]
        with psycopg.connect(DSN) as c:
            c.execute("SET SESSION AUTHORIZATION tappad_login_activacion")
            c.execute("SET LOCAL ROLE tappad_activador_privado")
            args=(5,"987654323",fecha,4490,"dbc554730f1141a48cf73881a4e9eb96")
            q="SELECT tappad_internal.registrar_pago_comercial(%s,%s,%s,%s,%s)"
            a=c.execute(q,args).fetchone()[0]
            self.assertEqual(a,c.execute(q,args).fetchone()[0])
            with self.assertRaises(psycopg.Error):
                with c.transaction():
                    c.execute(q,(5,"987654324",fecha,449,args[4]))
        with psycopg.connect(DSN) as c:
            self.assertEqual(c.execute("SELECT count(*) FROM public.pagos_tappad WHERE referencia_externa='987654323'").fetchone()[0],1)
            self.assertFalse(c.execute("SELECT has_function_privilege('authenticated','tappad_internal.registrar_pago_comercial(bigint,text,timestamptz,numeric,text)','execute')").fetchone()[0])

        # Usar las politicas productivas exactas con una suscripcion anual distinta del piloto.
        with psycopg.connect(DSN) as c:
            c.execute("GRANT tappad_activador_privado TO tappad_login_edge")
            c.execute((ROOT/"sql_membresia_edge_restringida.sql").read_text())
            c.execute((ROOT/"sql_limites_reversion_edge.sql").read_text())
            c.execute((ROOT/"sql_rls_comercial_general.sql").read_text())
            c.execute((ROOT/"sql_rls_reversion_general.sql").read_text())
            c.execute("DROP POLICY registro_anual_ci ON public.pagos_tappad")
            c.execute("INSERT INTO public.suscripciones_tappad VALUES(6,8,3,'mercadopago_produccion','annual-ci','pendiente',null,null),(7,9,3,'mercadopago_prueba','test-ci','pendiente',null,null)")
            fecha,fin=c.execute("SELECT now()-interval '1 second',now()-interval '1 second'+interval '1 year'").fetchone()
        for remoto,estado in (("refunded","reembolsado"),("charged_back","contracargo")):
            pid="987654325" if remoto=="refunded" else "987654326"
            with psycopg.connect(DSN) as c:
                c.execute("DELETE FROM tappad_internal.auditoria_estados_mercadopago WHERE suscripcion_id=6")
                c.execute("DELETE FROM public.activaciones_comerciales_tappad WHERE suscripcion_id=6")
                c.execute("DELETE FROM public.acceso_comercial_tappad WHERE cliente_id=8")
                c.execute("DELETE FROM public.pagos_tappad WHERE suscripcion_id=6")
                c.execute("UPDATE public.suscripciones_tappad SET estado='pendiente',fin_periodo=NULL WHERE id=6")
            evidencia=json.dumps(dict(verificacion_remota="confirmada",entorno="produccion",seller_id="11",payment_id=pid,preapproval_id="annual-ci",origen="consulta_directa_mercadopago"))
            with psycopg.connect(DSN) as c:
                c.execute("SET SESSION AUTHORIZATION tappad_login_edge")
                c.execute("SET LOCAL ROLE tappad_activador_privado")
                self.assertEqual(c.execute("SELECT count(*) FROM public.suscripciones_tappad WHERE id=7").fetchone()[0],0)
                args=(6,pid,fecha,4490,"annual-ci")
                pago=c.execute(q,args).fetchone()[0]
                self.assertEqual(pago,c.execute(q,args).fetchone()[0])
                with self.assertRaises(psycopg.Error):
                    with c.transaction():
                        c.execute(q,(6,"987654327",fecha,449,"annual-ci"))
                aq="SELECT tappad_internal.tappad_aplicar_activacion_comercial(8,6,%s,%s,%s,%s::jsonb)"
                self.assertTrue(c.execute(aq,(pago,fecha,fin,evidencia)).fetchone()[0])
                self.assertFalse(c.execute(aq,(pago,fecha,fin,evidencia)).fetchone()[0])
            with psycopg.connect(DSN) as c:
                self.assertEqual(c.execute("SELECT estado,vigente_hasta FROM public.acceso_comercial_tappad WHERE cliente_id=8").fetchone(),("habilitado",fin))
                c.execute("SET SESSION AUTHORIZATION tappad_login_edge")
                c.execute("SET LOCAL ROLE tappad_reversion_privada")
                self.assertEqual(c.execute("SELECT count(*) FROM public.suscripciones_tappad WHERE id=7").fetchone()[0],0)
                rq="SELECT tappad_internal.conciliar_reversion_pago(%s,6,%s,%s::jsonb)"
                self.assertTrue(c.execute(rq,(pago,remoto,evidencia)).fetchone()[0])
                self.assertFalse(c.execute(rq,(pago,remoto,evidencia)).fetchone()[0])
            with psycopg.connect(DSN) as c:
                self.assertEqual(c.execute("SELECT estado FROM public.pagos_tappad WHERE id=%s",(pago,)).fetchone()[0],estado)
                self.assertEqual(c.execute("SELECT estado FROM public.acceso_comercial_tappad WHERE cliente_id=8").fetchone()[0],"suspendido")
                self.assertEqual(c.execute("SELECT count(*) FROM tappad_internal.auditoria_estados_mercadopago WHERE suscripcion_id=6").fetchone()[0],1)

        with psycopg.connect(DSN) as c:
            c.execute((ROOT/"sql_vencimiento_general.sql").read_text())
            c.execute("INSERT INTO public.suscripciones_tappad VALUES(8,10,1,'mercadopago_produccion','monthly-exp','activa',now()-interval '1 day',null),(9,11,3,'mercadopago_produccion','annual-exp','activa',now()-interval '1 day',null),(10,12,3,'mercadopago_prueba','test-exp','activa',now()-interval '1 day',null),(11,13,3,'mercadopago_produccion','future-exp','activa',now()+interval '1 day',null)")
            c.execute("SET SESSION AUTHORIZATION tappad_login_edge")
            c.execute("SET LOCAL ROLE tappad_reversion_privada")
            self.assertEqual(c.execute("SELECT tappad_internal.vencer_comerciales()").fetchone()[0],2)
            self.assertEqual(c.execute("SELECT tappad_internal.vencer_comerciales()").fetchone()[0],0)
        with psycopg.connect(DSN) as c:
            self.assertEqual(c.execute("SELECT estado FROM public.suscripciones_tappad WHERE id BETWEEN 8 AND 11 ORDER BY id").fetchall(),[("vencida",),("vencida",),("activa",),("activa",)])
