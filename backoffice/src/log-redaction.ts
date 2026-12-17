export function redact(message:string){
 const fullUrl=message.includes('não cadastrada no site; URL da promoção: ')?message.match(/URL da promoção: (https?:\/\/[^\s<>"']+)/i)?.[1]:undefined;
 const protectedMessage=fullUrl?message.replace(fullUrl,'[URL_PROMOCAO_COMPLETA]'):message;
 return protectedMessage.replace(/https?:\/\/[^\s<>"']+/gi,(u)=>{try{const x=new URL(u);x.search='';x.hash='';x.username='';x.password='';return x.toString()}catch{return '[URL]'}}).replace(/\bBearer\s+\S+/gi,'Bearer [removido]').replace(/\b(?:sk-or-v1-|AIza)[A-Za-z0-9_-]+/gi,'[credencial removida]').replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,'[identificador removido]').replace('[URL_PROMOCAO_COMPLETA]',fullUrl||'').slice(0,4000)
}
