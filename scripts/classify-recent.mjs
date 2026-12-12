import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { buildBase, buildPrompt, parseChat, parseDecision } from '../backoffice/src/classify.ts';

const BASE='https://api.cloudflare.com/client/v4';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const safeText=x=>String(x||'').slice(0,180);
export const updateSql=`INSERT OR IGNORE INTO product_categories(product_id,category_id)
 SELECT ?, c.id FROM categories c WHERE c.deleted_at IS NULL AND c.id IN (SELECT value FROM json_each(?))
 AND EXISTS (SELECT 1 FROM catalog_latest cl JOIN publishings pb ON pb.id=cl.publishing_id JOIN products p ON p.id=cl.product_id
 WHERE cl.product_id=? AND cl.publishing_id=? AND pb.deleted_at IS NULL AND p.deleted_at IS NULL AND datetime(cl.publish_on)>=datetime(?) AND datetime(cl.publish_on)<datetime(?))
 AND NOT EXISTS (SELECT 1 FROM product_categories pc JOIN categories old ON old.id=pc.category_id WHERE pc.product_id=? AND old.deleted_at IS NULL)`;
export function decisionBody(model,base,categories){return {model,state:base.slice(0,12000),questions:Object.fromEntries(categories.map(c=>[`category_${c.id}`,{type:'noul',instructions:`Este produto pertence à categoria ${c.name}? ${c.description.slice(0,2000)}`}]))}}
export async function run({account,token,encryptionKey,start,end,fetcher=fetch,progress=console.log,saveReport=async()=>{}}){
 if(!account||!token||!encryptionKey)throw Error('Faltam credenciais de execução.');
 const from=Date.parse(start),to=Date.parse(end);if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to||to-from>8*86400000)throw Error('Intervalo inválido.');
 const cfg=JSON.parse(await readFile(new URL('../backoffice/wrangler.jsonc',import.meta.url),'utf8'));
 const catalog=cfg.d1_databases.find(x=>x.binding==='CATALOG_DB')?.database_id,manager=cfg.d1_databases.find(x=>x.binding==='DB')?.database_id;
 if(!catalog||!manager)throw Error('Vínculos D1 ausentes.');
 async function query(db,sql,params=[]){
  const r=await fetcher(`${BASE}/accounts/${account}/d1/database/${db}/query`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({sql,params})});
  if(!r.ok)throw Error(`D1 HTTP ${r.status}`);const body=await r.json();if(!body.success||!body.result?.[0]?.success)throw Error('Falha ao consultar o D1.');return body.result[0];
 }
 const settingRows=(await query(manager,"SELECT key,value FROM app_settings WHERE key IN ('visionApiKey','editorModel','categoryModel','categoryEnabled','editorTags')")).results;
 const settings=new Map(settingRows.map(x=>[x.key,x.value]));if(settings.get('categoryEnabled')==='0')throw Error('Classificação de categorias está desativada nas configurações.');
 if(!settings.get('visionApiKey'))throw Error('Chave OpenRouter não cadastrada.');
 const [iv,data]=settings.get('visionApiKey').split('.'),decode=s=>Uint8Array.from(Buffer.from(s,'base64'));
 let apiKey;try{const k=await crypto.subtle.importKey('raw',decode(encryptionKey),'AES-GCM',false,['decrypt']);apiKey=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv)},k,decode(data)))}catch{throw Error('Não foi possível abrir a credencial OpenRouter.')}
 const categories=(await query(catalog,"SELECT id,name,COALESCE(description,'') AS description FROM categories WHERE deleted_at IS NULL ORDER BY name")).results;
 if(!categories.length)throw Error('Não há categorias ativas.');
 const editor=settings.get('editorModel')||'google/gemini-2.5-flash-lite', model=settings.get('categoryModel')||editor;
 const decision=model.replace(/^~/,'').toLowerCase().startsWith('typesafe/jev'),includeTags=!decision&&model===editor&&settings.get('editorTags')==='1';
 async function call(path,body){
  for(let attempt=0;attempt<5;attempt++){
   let r;try{r=await fetcher('https://openrouter.ai'+path,{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json','X-Title':'DescontoBom Manager'},body:JSON.stringify(body),signal:AbortSignal.timeout(90000)})}catch{if(attempt<4){await pause(1000*2**attempt);continue}throw Error('Falha de conexão com OpenRouter')}
   if(!r.ok){if((r.status===429||r.status>=500)&&attempt<4){await pause(1000*2**attempt);continue}throw Error(`OpenRouter HTTP ${r.status}`)}
   return r.json();
  }
 }
 async function classify(row){
  const base=buildBase(row,JSON.parse(row.tags||'[]'));
  if(decision)return parseDecision(await call('/api/alpha/decisions',decisionBody(model,base,categories)),categories);
  const prompt=buildPrompt(base,categories,includeTags),ask=(json,max_tokens)=>call('/api/v1/chat/completions',{model,temperature:0.4,max_tokens,...(json?{response_format:{type:'json_object'}}:{}),usage:{include:true},messages:[{role:'user',content:prompt}]});
  let reply=await ask(true,3000),text=reply?.choices?.[0]?.message?.content;if(!text?.trim()){reply=await ask(false,6000);text=reply?.choices?.[0]?.message?.content}if(!text?.trim())throw Error('Resposta vazia');
  return parseChat(text,categories,includeTags).categories;
 }
 const summary={start,end,model,examined:0,classified:0,no_confident_category:0,changed_during_processing:0,errors:[],unclassified:[],classified_offers:[]};
 const select=`SELECT cl.publishing_id AS publishing_id,p.id AS product_id,p.name,COALESCE(p.description,'') AS description,COALESCE(s.name,'') AS store_name,COALESCE(p.full_price,0) AS full_price,COALESCE(p.discounted_price,0) AS discounted_price,COALESCE(p.rating,0) AS rating,COALESCE(p.rating_count,0) AS rating_count,
 COALESCE((SELECT json_group_array(json_object('name',t.name,'slug',t.slug)) FROM product_tags pt JOIN tags t ON t.id=pt.tag_id WHERE pt.product_id=p.id AND t.deleted_at IS NULL),'[]') AS tags
 FROM catalog_latest cl JOIN products p ON p.id=cl.product_id JOIN publishings pb ON pb.id=cl.publishing_id LEFT JOIN stores s ON s.id=cl.store_id
 WHERE pb.id>? AND p.deleted_at IS NULL AND pb.deleted_at IS NULL AND datetime(cl.publish_on)>=datetime(?) AND datetime(cl.publish_on)<datetime(?)
 AND NOT EXISTS (SELECT 1 FROM product_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.product_id=p.id AND c.deleted_at IS NULL) ORDER BY pb.id LIMIT 50`;
 let cursor=0;
 for(;;){
  const rows=(await query(catalog,select,[cursor,start,end])).results;if(!rows.length)break;cursor=rows.at(-1).publishing_id;
  let next=0;async function worker(){while(next<rows.length){const row=rows[next++];summary.examined++;
   try{const ids=await classify(row);if(!ids?.length){summary.no_confident_category++;summary.unclassified.push({publication_id:row.publishing_id,product_id:row.product_id});continue}
    const written=await query(catalog,updateSql,[row.product_id,JSON.stringify(ids),row.product_id,row.publishing_id,start,end,row.product_id]);
    if((written.meta?.changes||0)>0){summary.classified++;summary.classified_offers.push({publication_id:row.publishing_id,product_id:row.product_id,categories:ids})}else summary.changed_during_processing++;
   }catch(e){summary.errors.push({publication_id:row.publishing_id,product_id:row.product_id,error:safeText(e instanceof Error?e.message:'Erro inesperado')})}
  }}
  await Promise.all(Array.from({length:Math.min(5,rows.length)},worker));await saveReport(summary);
  progress(`Processadas ${summary.examined}: ${summary.classified} classificadas, ${summary.no_confident_category} sem confiança, ${summary.errors.length} com erro, ${summary.changed_during_processing} alteradas durante o processamento.`);
 }
 await saveReport(summary);return summary;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const reportPath=process.env.REPORT_PATH||'/tmp/classificacao-ofertas.json';
 try{const result=await run({account:process.env.CLOUDFLARE_ACCOUNT_ID,token:process.env.CLOUDFLARE_API_TOKEN,encryptionKey:process.env.SETTINGS_ENCRYPTION_KEY,start:process.env.RANGE_START,end:process.env.RANGE_END,saveReport:r=>writeFile(reportPath,JSON.stringify(r,null,2))});console.log(`Finalizado: ${result.classified} classificadas; ${result.no_confident_category} sem confiança; ${result.errors.length} erros; ${result.changed_during_processing} alteradas por outra operação.`);if(result.errors.length)process.exitCode=1}
 catch(e){console.error('Não foi possível concluir a classificação:',safeText(e instanceof Error?e.message:'erro inesperado'));process.exitCode=1}
}
