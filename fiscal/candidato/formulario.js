// Componente candidato; recibe un adaptador autenticado del portal, no claves privilegiadas.
export function montarFormularioFiscal(root, api) {
 const form=document.createElement("form");
 const fields=[["tipo","Personalidad jurídica"],["rfc","RFC"],["nombre_fiscal","Nombre o razón social fiscal"],["codigo_postal","Código postal fiscal"],["regimen","Régimen fiscal (clave SAT)"],["uso_cfdi","Uso CFDI (clave SAT)"]];
 const inputs={};
 for(const [key,label] of fields){
 const l=document.createElement("label");l.textContent=label;
 const el=document.createElement(key==="tipo"?"select":"input");el.name=key;el.required=true;
 if(key==="tipo"){for(const [v,t] of [["fisica","Persona física"],["moral","Persona moral"]]){const o=document.createElement("option");o.value=v;o.textContent=t;el.append(o);}}
 else {el.maxLength={rfc:13,nombre_fiscal:300,codigo_postal:5,regimen:3,uso_cfdi:3}[key];el.autocomplete="off";}
 l.append(el);form.append(l);inputs[key]=el;
 }
 const button=document.createElement("button");button.type="submit";button.textContent="Guardar datos fiscales";button.disabled=true;
 const status=document.createElement("p");status.setAttribute("role","status");form.append(button,status);root.replaceChildren(form);
 api.leer().then(data=>{for(const [key] of fields)if(data?.[key]!=null)inputs[key].value=data[key];button.disabled=false;}).catch(()=>{status.textContent="No fue posible consultar los datos fiscales.";});
 form.addEventListener("submit",async e=>{e.preventDefault();button.disabled=true;try{const data=Object.fromEntries(fields.map(([key])=>[key,inputs[key].value.trim()]));data.rfc=data.rfc.toUpperCase();data.uso_cfdi=data.uso_cfdi.toUpperCase();await api.guardar(data);status.textContent="Datos guardados, pendientes de verificación fiscal.";}catch{status.textContent="No fue posible guardar los datos.";}finally{button.disabled=false;}});
}
