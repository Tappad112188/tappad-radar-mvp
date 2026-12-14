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
 def test_checkout_servidor(self):
  s=(ROOT/'supabase/functions/tappad-checkout-productivo/index.ts').read_text()
  self.assertIn('docs?.length!==4',s)
  self.assertIn('if(!plan||!publico||!plan.activo)',s)
  self.assertLess(s.index('legal_not_released'),s.index('consentimientos_recurrentes_tappad'))
 def test_integridad_html(self):
  from html.parser import HTMLParser
  class Parser(HTMLParser):
   def __init__(self): super().__init__(); self.inside=False; self.docs=[]
   def handle_starttag(self,tag,attrs):
    if tag=='pre': self.inside=True; self.docs.append('')
   def handle_endtag(self,tag):
    if tag=='pre': self.inside=False
   def handle_data(self,data):
    if self.inside: self.docs[-1]+=data
  p=Parser(); p.feed((ROOT/'portal/legal-candidato.html').read_text())
  d=json.loads((ROOT/'legal/candidato/documentos.json').read_text())
  self.assertEqual(p.docs,list(d['documentos'].values()))
if __name__=='__main__': unittest.main()
