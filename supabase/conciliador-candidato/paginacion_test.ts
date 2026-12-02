import {listarPagos} from "./paginacion.ts";
function assert(v:boolean){if(!v)throw Error("assert");}
function fake(n:number){return async(path:string)=>{const offset=Number(new URL("https://example.invalid"+path).searchParams.get("offset"));return {paging:{total:n,offset},results:Array.from({length:Math.min(100,Math.max(0,n-offset))},(_,i)=>({id:String(offset+i+1),preapproval_id:"sub1"}))};};}
for(const n of [0,1,99,100,101,250])Deno.test("pagos "+n,async()=>assert((await listarPagos(fake(n),"sub1")).length===n));
Deno.test("limite seguro",async()=>{let rejected=false;try{await listarPagos(fake(101),"sub1",1);}catch{rejected=true;}assert(rejected);});
Deno.test("pagina incompleta",async()=>{let rejected=false;try{await listarPagos(async()=>({paging:{total:101},results:[]}),"sub1");}catch{rejected=true;}assert(rejected);});
Deno.test("duplicado entre paginas",async()=>{let rejected=false;try{await listarPagos(async(path)=>{const r=await fake(101)(path);if(r.paging.offset===100)r.results[0].id="1";return r;},"sub1");}catch{rejected=true;}assert(rejected);});
