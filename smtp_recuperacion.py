"""Reintentos limitados exclusivamente antes de intentar entregar el mensaje."""
import smtplib
import time

def conectar_seguro(fabrica, autenticar, intentos=3, esperar=time.sleep):
    for intento in range(intentos):
        smtp = None
        try:
            smtp = fabrica()
            autenticar(smtp)
            return smtp
        except smtplib.SMTPAuthenticationError:
            if smtp is not None:
                smtp.close()
            raise
        except (OSError, smtplib.SMTPServerDisconnected, smtplib.SMTPConnectError) as exc:
            if smtp is not None:
                smtp.close()
            if isinstance(exc, smtplib.SMTPException) and not isinstance(exc, smtplib.SMTPServerDisconnected) and not (isinstance(exc, smtplib.SMTPConnectError) and 400 <= exc.smtp_code < 500):
                raise
            if intento + 1 == intentos:
                raise
            esperar(2 ** intento)
        except Exception:
            if smtp is not None:
                smtp.close()
            raise
