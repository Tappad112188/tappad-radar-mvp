import {inicioCiclo} from "./ciclos.ts";
const now="2026-12-02T00:00:00Z";
for(const [name,pago,fin,esperado,diferido] of [
 ["primer pago","2026-11-15T00:00:00Z",null,"2026-11-15T00:00:00.000Z",false],
 ["recuperacion tardia","2026-12-01T00:00:00Z","2026-09-01T00:00:00Z","2026-12-01T00:00:00.000Z",false],
 ["renovacion anticipada","2026-12-01T00:00:00Z","2026-12-10T00:00:00Z","2026-12-10T00:00:00.000Z",true],
 ["renovacion puntual","2026-12-01T00:00:00Z","2026-12-01T00:00:00Z","2026-12-01T00:00:00.000Z",false]
] as const)Deno.test(name,()=>{const r=inicioCiclo(pago,fin,now);if(r.inicio!==esperado||r.diferido!==diferido)throw Error("cycle");});
Deno.test("rechaza pago futuro",()=>{let ok=false;try{inicioCiclo("2026-12-03T00:00:00Z",null,now);}catch{ok=true;}if(!ok)throw Error("future");});
