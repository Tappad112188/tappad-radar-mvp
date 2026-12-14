import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const docs=['terminos','privacidad','privacidad_simplificada','politica_comercial'].map(tipo=>({tipo,version:'1.1-candidata',contenido:'test'}));
async function invoke(name,{approved=true,publico=false,body,accepted=docs,remoteDate}={}){
 let handler;const writes=[];let calls=0; const ref='12345678-1234-1234-1234-123456789012';
 const user={id:'ci-user',email:'ci@example.invalid',email_confirmed_at:'2026-01-01'};
 const tables={consentimientos_recurrentes_tappad:{id:42},mercadopago_planes_tappad:{mercadopago_plan_id:'plan'},mercadopago_intentos_contratacion_tappad:{id:1},administradores_tappad:null,usuarios_clientes_tappad:[{cliente_id:99}],clientes:{correo:user.email,activo:true},configuracion_legal_tappad:{aprobado:approved},documentos_legales_tappad:approved?docs:[],consentimientos_legales_tappad:accepted,planes_tappad:[{id:1,activo:true,precio_mxn:449,periodicidad:'mensual'}]};
 const db={auth:{getUser:async()=>({data:{user}})},rpc:async(name)=>({data:name==='tappad_reservar_checkout_productivo'?{referencia:ref,intento_id:1,estado:'preparado'}:true,error:null}),from(t){const q={then(resolve){resolve({data:tables[t],error:null})},select(){return q},eq(){return q},in(){return q},single(){return q},maybeSingle(){return q},update(v){writes.push([t,v]);return q},upsert(v){writes.push([t,v]);return q},insert(v){writes.push([t,v]);return q}};return q}};
 const deno={serve:f=>handler=f,env:{get:k=>k==='TAPPAD_CHECKOUT_PUBLICO'?(publico?'SI':'NO'):'fake'}};
 const src=readFileSync('supabase/functions/'+name+'/index.ts','utf8').replace(/^import .*;\s*$/gm,'');
 const helpers=new Function(stripTypeScriptTypes(readFileSync('supabase/functions/tappad-checkout-productivo/checkout.ts','utf8').replaceAll('export function','function'),{mode:'transform'})+';return {buildCheckout,verifyCheckout}')();
 new Function('Deno','createClient','fetch','buildCheckout','verifyCheckout',stripTypeScriptTypes(src,{mode:'transform'}))(deno,()=>db,async(url)=>{calls++;if(!remoteDate)throw Error('provider blocked in CI');const auto_recurring={transaction_amount:449,currency_id:'MXN',frequency_type:'months',frequency:1,start_date:remoteDate};return Response.json(url.endsWith('/users/me')?{id:123,site_id:'MLM',tags:[]}:url.includes('/preapproval_plan/')?{id:'plan',status:'active',collector_id:123,auto_recurring}:{id:'sub',status:'pending',collector_id:123,external_reference:ref,auto_recurring,init_point:'https://www.mercadopago.com.mx/subscriptions/checkout?preapproval_id=sub'})},helpers.buildCheckout,helpers.verifyCheckout);
 const response=await handler(new Request('https://ci.invalid',{method:'POST',headers:{Authorization:'Bearer fake'},body:JSON.stringify(body)}));
 return {status:response.status,data:await response.json(),writes,calls};
}
test('aceptacion registra cuatro versiones y rechaza candidatos',async()=>{
 const body={accion:'aceptar',acepto:true,versiones:docs};
 const good=await invoke('tappad-servicios-legales',{body});assert.equal(good.status,200);assert.equal(good.writes[0][1].length,4);assert.ok(good.writes[0][1].every(d=>d.usuario_id==='ci-user'&&d.cliente_id===99&&d.version==='1.1-candidata'));
 const bad=await invoke('tappad-servicios-legales',{body,approved:false});assert.equal(bad.status,409);assert.equal(bad.writes.length,0);
});
test('checkout bloqueado sin llamadas al proveedor',async()=>{
 const r=await invoke('tappad-checkout-productivo',{body:{}});assert.equal(r.status,409);assert.equal(r.data.error,'checkout_not_released');assert.equal(r.calls,0);assert.equal(r.writes.length,0);
});
test('consentimiento ausente o importe incorrecto se rechaza',async()=>{
 for(const body of [{},{consentimiento_recurrente:true,version_politica:'1.1-candidata',importe:1,periodicidad:'mensual'}]){
 const r=await invoke('tappad-checkout-productivo',{publico:true,body:{confirm:'CREAR_CHECKOUT_PRODUCTIVO',plan_id:1,...body}});assert.equal(r.status,409);assert.equal(r.data.error,'recurring_consent_required');assert.equal(r.calls,0);assert.equal(r.writes.length,0);}
});

const validBody=()=>({confirm:'CREAR_CHECKOUT_PRODUCTIVO',plan_id:1,consentimiento_recurrente:true,version_politica:'1.1-candidata',importe:449,periodicidad:'mensual',fecha_cobro_informada:new Date().toISOString()});
test('rechaza fechas ausentes o fuera de ventana',async()=>{for(const fecha of [undefined,'incorrecta','2020-01-01',new Date(Date.now()+86400000).toISOString()]){const r=await invoke('tappad-checkout-productivo',{publico:true,body:{...validBody(),fecha_cobro_informada:fecha}});assert.equal(r.data.error,'invalid_billing_date');assert.equal(r.calls,0);assert.equal(r.writes.length,0)}});
test('consentimiento inmediato válido registra ambas fechas',async()=>{const body=validBody();const r=await invoke('tappad-checkout-productivo',{publico:true,body,remoteDate:body.fecha_cobro_informada});assert.equal(r.status,200);assert.ok(r.writes.some(([t,v])=>t==='consentimientos_recurrentes_tappad'&&v.fecha_cobro_informada===body.fecha_cobro_informada));assert.ok(r.writes.some(([t,v])=>t==='consentimientos_recurrentes_tappad'&&v.fecha_cobro_confirmada===body.fecha_cobro_informada))});
test('fecha remota incompatible impide entregar checkout',async()=>{const r=await invoke('tappad-checkout-productivo',{publico:true,body:validBody(),remoteDate:'2020-01-01'});assert.equal(r.status,502);assert.equal(r.data.checkout_url,undefined);assert.ok(!r.writes.some(([t,v])=>v.fecha_cobro_confirmada))});
