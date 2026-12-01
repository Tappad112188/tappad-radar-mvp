import unittest
from unittest.mock import Mock
import smtplib
from smtp_recuperacion import conectar_seguro

class Recuperacion(unittest.TestCase):
    def test_transitorio(self):
        smtp=Mock()
        fabrica=Mock(side_effect=[TimeoutError(),smtp])
        self.assertIs(conectar_seguro(fabrica,Mock(),esperar=Mock()),smtp)
        self.assertEqual(fabrica.call_count,2)
        smtp.send_message.assert_not_called()
    def test_agotamiento(self):
        fabrica=Mock(side_effect=TimeoutError())
        with self.assertRaises(TimeoutError):
            conectar_seguro(fabrica,Mock(),esperar=Mock())
        self.assertEqual(fabrica.call_count,3)
    def test_autenticacion(self):
        smtp=Mock()
        fabrica=Mock(return_value=smtp)
        with self.assertRaises(smtplib.SMTPAuthenticationError):
            conectar_seguro(fabrica,Mock(side_effect=smtplib.SMTPAuthenticationError(535,b"denied")),esperar=Mock())
        self.assertEqual(fabrica.call_count,1)
        smtp.close.assert_called_once()
    def test_desconexion_previa(self):
        a,b=Mock(),Mock()
        fabrica=Mock(side_effect=[a,b])
        self.assertIs(conectar_seguro(fabrica,Mock(side_effect=[smtplib.SMTPServerDisconnected(),None]),esperar=Mock()),b)
        a.close.assert_called_once()
        b.send_message.assert_not_called()
