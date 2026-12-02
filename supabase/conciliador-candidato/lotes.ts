// Seleccion circular por cursor. El llamador debe persistir el cursor solo
// despues de registrar el resultado de cada suscripcion, incluso los errores.
export async function seleccionarLote<T extends {id:string}>(leer:(cursor:string,limite:number)=>Promise<T[]>,cursor:string,limite=10):Promise<T[]>{
 if(!/^\d+$/.test(cursor)||!Number.isInteger(limite)||limite<1||limite>100)throw Error("cursor");
 const validar=(rows:T[],desde:string,max:number)=>{
  if(rows.length>max)throw Error("batch_limit");
  let prev=BigInt(desde);
  for(const row of rows){if(!/^\d+$/.test(row.id)||BigInt(row.id)<=prev)throw Error("batch_order");prev=BigInt(row.id);}
  return rows;
 };
 const rows=validar(await leer(cursor,limite),cursor,limite);
 if(rows.length||cursor==="0")return rows;
 return validar(await leer("0",limite),"0",limite);
}
