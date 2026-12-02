export function condicionesPlan(planId:number,periodicidad:string,precio:unknown){
 const monto=Number(precio);
 if(planId===1&&periodicidad==="mensual"&&monto===449)return {monto,frecuencia:1,intervalo:"1 month"};
 if(planId===3&&periodicidad==="anual"&&monto===4490)return {monto,frecuencia:12,intervalo:"1 year"};
 throw Error("plan_invalido");
}
