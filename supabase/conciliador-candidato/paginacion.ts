// Candidato de conciliacion: no conectado al ejecutor productivo.
export async function listarPagos(get:(path:string)=>Promise<any>,sid:string,maxPaginas=20){
 if(!/^[a-zA-Z0-9_-]{1,128}$/.test(sid))throw Error("referencia");
 const limit=100, rows:any[]=[], ids=new Set<string>();
 let total:number|undefined;
 for(let page=0;page<maxPaginas;page++){
  const offset=page*limit;
  const r=await get("/authorized_payments/search?preapproval_id="+encodeURIComponent(sid)+"&limit="+limit+"&offset="+offset);
  if(!Array.isArray(r.results)||!Number.isSafeInteger(r.paging?.total)||r.paging.total<0||r.results.length>limit)throw Error("pagination");
  if(total!==undefined&&total!==r.paging.total)throw Error("pagination_changed");
  total=r.paging.total;
  if(r.paging.offset!==undefined&&r.paging.offset!==offset)throw Error("pagination_offset");
  if(r.results.length!==Math.min(limit,Math.max(0,total!-offset)))throw Error("pagination_incomplete");
  for(const row of r.results){
   const id=String(row.id??"");
   if(!/^\d+$/.test(id)||ids.has(id)||String(row.preapproval_id)!==sid)throw Error("pagination_identity");
   ids.add(id);rows.push(row);
  }
  if(rows.length===total)return rows;
 }
 throw Error("pagination_budget");
}
