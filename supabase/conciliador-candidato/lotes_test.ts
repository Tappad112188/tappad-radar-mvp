import {seleccionarLote} from "./lotes.ts";
const rows=Array.from({length:125},(_,i)=>({id:String(i+1)}));
const leer=async(c:string,n:number)=>rows.filter(r=>BigInt(r.id)>BigInt(c)).slice(0,n);
Deno.test("recorre mas de cien y vuelve al inicio",async()=>{let cursor="0";const ids=new Set<string>();for(let i=0;i<13;i++){const lote=await seleccionarLote(leer,cursor);for(const r of lote)ids.add(r.id);cursor=lote.at(-1)!.id;}if(ids.size!==125)throw Error("coverage");if((await seleccionarLote(leer,cursor))[0].id!=="1")throw Error("wrap");});
Deno.test("sin candidatos",async()=>{if((await seleccionarLote(async()=>[],"25")).length)throw Error("empty");});
Deno.test("rechaza cursor regresivo",async()=>{let ok=false;try{await seleccionarLote(async()=>[{id:"1"}],"2");}catch{ok=true;}if(!ok)throw Error("order");});
