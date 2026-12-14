import json, unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
class Legal(unittest.TestCase):
 def test_documentos(self):
  d=json.loads((ROOT/'legal/candidato/documentos.json').read_text())
  self.assertFalse(d['aprobado'])
  self.assertIsNone(d['domicilio_comercial'])
  self.assertEqual(set(d['documentos']),{'terminos','privacidad','privacidad_simplificada','politica_comercial'})
  for k in ('terminos','privacidad','privacidad_simplificada'):
   self.assertIn('{{domicilio_comercial}}',d['documentos'][k])
 def test_portal(self):
  h=(ROOT/'portal/index.html').read_text()
  self.assertLess(h.index('legal-candidato.html'),h.index('<form id="signup">'))
  self.assertEqual(h.count('IVA incluido'),2)
  self.assertTrue((ROOT/'portal/legal-candidato.html').exists())
 def test_bloqueo(self):
  js=(ROOT/'portal/app.js').read_text()
  self.assertIn('const registroHabilitado=false;',js)
  self.assertIn('bloquear(); return;',js)
  self.assertIn('return; // Candidato legal: impedir contratación',js)
 def test_cancelacion_preservada(self):
  js=(ROOT/'portal/app.js').read_text()
  self.assertIn('tappad-cancelar-renovacion',js)
  self.assertIn('data?.renovacion_cancelada',js)
if __name__=='__main__': unittest.main()
