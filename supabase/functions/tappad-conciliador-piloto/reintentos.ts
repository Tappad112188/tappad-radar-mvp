export async function consultarConReintentos(path:string,token:string,request:typeof fetch=fetch,esperar:(ms:number)=>Promise<unknown>=(ms)=>new Promise(resolve=>setTimeout(resolve,ms))){
 for(let intento=0;intento<3;intento++){
 let r:Response;
 try{r=await request("https://api.mercadopago.com"+path,{headers:{Authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(5000)});}
 catch(e){if(intento===2)throw e;await esperar(500*(intento+1));continue;}
 if(r.ok)return await r.json();
 if(![429,500,502,503,504].includes(r.status)||intento===2)throw Error("provider");
 const retry=r.headers.get("Retry-After");
 const delay=retry?Number(retry)*1000:500*(intento+1);
 if(!Number.isFinite(delay)||delay>3000)throw Error("provider_retry_later");
 await esperar(Math.max(0,delay));
 }
 throw Error("provider");
}
