"""Recupera confirmaciones de base de datos tras aceptación SMTP.
Nunca realiza SMTP ni libera reservas inciertas.
"""
import time

def confirmar_aceptacion(actualizar, consultar, cid, lid, esperar=time.sleep):
    for intento in range(3):
        try:
            actualizar(cid,lid)
            return
        except Exception:
            try:
                filas=consultar(cid,lid)
                if len(filas)==1 and filas[0].get("estado")=="enviado" and filas[0].get("enviado_en"):
                    return
            except Exception:
                pass
            if intento==2:
                raise RuntimeError("SMTP aceptado; confirmacion pendiente. NO reenviar")
            esperar(2**intento)
