import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const docs=['terminos','privacidad','privacidad_simplificada','politica_comercial'].map(tipo=>({tipo,version:'1.1-candidata',contenido:'test'}));
async function invoke(name,{approved=true,publico=false,body,accepted=docs}={}){
 let handler;const writes=[];let calls=0;
 const user={id:'ci-user',email:'ci@example.invalid',email_confirmed_at:'2026-01-01'};
 const tables={administradores_tappad:null,usuarios_clientes_tappad:[{cliente_id:99}],clientes:{correo:user.email,activo:true},configuracion_legal_tappad:{aprobado:approved},documentos_legales_tappad:approved?docs:[],consentimientos_legales_tappad:accepted,planes_tappad:[{id:1,activo:true,precio_mxn:449,periodicidad:'mensual'}]};
 const db={auth:{getUser:async()=>({data:{user}})},from(t){const q={then(resolve){resolve({data:tables[t],error:null})},select(){return q},eq(){return q},in(){return q},single(){return q},maybeSingle(){return q},upsert(v){writes.push([t,v]);return q},insert(v){writes.push([t,v]);return q}};return q}};
 const deno={serve:f=>handler=f,env:{get:k=>k==='TAPPAD_CHECKOUT_PUBLICO'?(publico?'SI':'NO'):'fake'}};
 const src=readFileSync('supabase/functions/'+name+'/index.ts','utf8').replace(/^import .*;\s*$/gm,'');
 new Function('Deno','createClient','fetch',stripTypeScriptTypes(src,{mode:'transform'}))(deno,()=>db,async()=>{calls++;throw Error('provider blocked in CI')});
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
