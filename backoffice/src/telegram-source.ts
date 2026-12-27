import { adminify } from './admin';
import { encrypt, decrypt } from './crypto';
interface Env { DB: D1Database; CATALOG_DB: D1Database; SETTINGS_ENCRYPTION_KEY?: string; CATEGORY_MEDIA?: R2Bucket }
const esc = (x: unknown) => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const response = (x: object, status = 200) => Response.json(x, {status, headers:{'Cache-Control':'no-store'}});
const digest = async (s:string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Config = {chat_id:string; secret:string; token:string; enabled:number};
async function config(db:D1Database) { return db.prepare('SELECT chat_id,secret,token,enabled FROM telegram_source WHERE id=1').first<Config>(); }
export function extractLinks(message:any):string[] {
 const candidates:string[]=[];
 for (const [text,entities] of [[message?.text,message?.entities],[message?.caption,message?.caption_entities]] as [unknown,unknown][]) {
  if(typeof text !== 'string') continue;
  const found=text.match(/https?:\/\/[^\s<>"']+/gi)||[]; candidates.push(...found.map(x=>x.replace(/[.,!?;:)\]}]+$/,'')));
  if(Array.isArray(entities)) for(const entity of entities) if(entity?.type==='text_link'&&typeof entity.url==='string') candidates.push(entity.url);
 }
 return [...new Set(candidates)].filter(x=>{try {const u=new URL(x); return ['https:','http:'].includes(u.protocol) && !u.username && !u.password && u.hostname.includes('.') && !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/i.test(u.hostname) && x.length<=2048;}catch{return false}}).slice(0,20);
}
export async function telegramWebhook(req:Request,env:Env):Promise<Response> {
 if(req.method!=='POST')return response({error:'Método não permitido'},405);
 const conf=await config(env.DB); if(!conf || req.headers.get('X-Telegram-Bot-Api-Secret-Token')!==conf.secret) return response({error:'Não autorizado'},403);
 if(!conf.enabled)return response({ok:true});
 const raw=await req.text();if(raw.length>100000)return response({error:'Mensagem muito grande'},413);
 let body:any;try {body=JSON.parse(raw)} catch {return response({error:'JSON inválido'},400)}
 const msg=body?.message; if(!msg || !['group','supergroup'].includes(msg.chat?.type) || String(msg.chat.id)!==conf.chat_id || !Number.isSafeInteger(msg.message_id)) return response({ok:true});
 const links=extractLinks(msg); if(links.length) await env.DB.batch(links.map(url=>env.DB.prepare('INSERT OR IGNORE INTO telegram_source_queue(chat_id,message_id,url,created_at,status) VALUES(?,?,?,?,\'pending\')').bind(conf.chat_id,msg.message_id,url,new Date().toISOString())));
 return response({ok:true});
}
async function authSpider(req:Request, env:Env) { const key=req.headers.get('x-api-key')||''; if(!idPattern.test(key))return null; return env.DB.prepare('SELECT id FROM spiders WHERE key_hash=? AND enabled=1').bind(await digest(key.toLowerCase())).first<{id:string}>(); }
export function noticeContent(status:string,siteUrl:string) {
 let url='';
 if(status==='done') { try {const parsed=new URL(siteUrl);if(parsed.protocol==='https:'&&parsed.hostname==='descontobom.com'&&parsed.pathname.startsWith('/promocao/')&&!parsed.username&&!parsed.password)url=parsed.toString();}catch{} }
 return {text:status==='done'?'✅ Oferta publicada no DescontoBom!':'⚠️ Não foi possível publicar esta oferta. Consulte a fila no Manager para ver o motivo.',...(url?{reply_markup:{inline_keyboard:[[{text:'Ver oferta no DescontoBom',url}]]}}:{})};
}
async function sendNotice(env:Env,id:number):Promise<boolean> {
 const claimed=await env.DB.prepare("UPDATE telegram_source_notices SET status='sending',error=NULL WHERE queue_id=? AND status IN ('pending','failed') RETURNING queue_id,site_url").bind(id).first<{queue_id:number;site_url:string}>();
 if(!claimed)return false;
 try {
  const [conf,item]=await Promise.all([config(env.DB),env.DB.prepare('SELECT chat_id,message_id,status FROM telegram_source_queue WHERE id=?').bind(id).first<{chat_id:string;message_id:number;status:string}>()]);
  if(!conf || !item || conf.chat_id!==item.chat_id || !env.SETTINGS_ENCRYPTION_KEY) throw new Error('Bot ou grupo indisponível');
  const token=await decrypt(conf.token,env.SETTINGS_ENCRYPTION_KEY);
  const content=noticeContent(item.status,claimed.site_url);
  const r=await fetch(`https://api.telegram.org/bot${token}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:item.chat_id,...content,reply_parameters:{message_id:item.message_id,allow_sending_without_reply:true}})});
  const body=await r.json() as {ok?:boolean};if(!r.ok||!body.ok)throw new Error('Telegram não aceitou o envio (HTTP '+r.status+')');
  await env.DB.prepare("UPDATE telegram_source_notices SET status='sent',error=NULL WHERE queue_id=? AND status='sending'").bind(id).run();return true;
 } catch(e) {
  await env.DB.prepare("UPDATE telegram_source_notices SET status='failed',error=? WHERE queue_id=? AND status='sending'").bind(String(e instanceof Error?e.message:'Falha ao enviar').slice(0,200),id).run();return false;
 }
}
const couponDestinationPattern=/(?:url|link)\s+(?:de\s+destino|da\s+loja|de\s+compra|de\s+afiliado|para\s+(?:usar|resgatar|comprar|a\s+loja|redirecionar)|de\s+redirecionamento)\s*[:\-]\s*(https:\/\/[^\s<>"']+)/i;
export async function telegramQueue(req:Request,env:Env):Promise<Response> {
 if(req.method!=='POST')return response({error:'Método não permitido'},405);
 const spider=await authSpider(req,env);if(!spider)return response({error:'Não autorizado'},401);
 let data:any;try {data=await req.json()} catch{return response({error:'JSON inválido'},400)}
 const now=new Date().toISOString();
 if(data.action==='claim') {
  const token=crypto.randomUUID(),until=new Date(Date.now()+2*60*60*1000).toISOString();
 const row=await env.DB.prepare(`UPDATE telegram_source_queue SET status='leased',lease_token=?,lease_spider=?,lease_until=?,attempts=attempts+1 WHERE id=(SELECT id FROM telegram_source_queue WHERE (status='pending' OR (status='leased' AND lease_until<?)) AND (chat_id='__manager__' OR (?=1 AND chat_id='__coupon_input__') OR (?=1 AND (chat_id LIKE '__coupon_list__:%' OR chat_id LIKE '__coupon_product__:%')) OR (chat_id LIKE '__ext__:%' AND EXISTS(SELECT 1 FROM extensions e WHERE e.id=substr(chat_id,9) AND e.enabled=1)) OR (chat_id NOT LIKE '__coupon_%' AND chat_id NOT LIKE '__ext__:%' AND EXISTS(SELECT 1 FROM telegram_source WHERE id=1 AND enabled=1))) ORDER BY id LIMIT 1) RETURNING id,url,lease_token,chat_id`).bind(token,spider.id,until,now,data.coupon_input===true?1:0,data.coupon_lists===true?1:0).first();
  return response({item:row||null});
 }
 if((data.action==='coupon_input_get' || data.action==='coupon_input_submit') && Number.isSafeInteger(data.id) && idPattern.test(data.lease_token||'')) {
  const lease=await env.DB.prepare("SELECT url,message_id FROM telegram_source_queue WHERE id=? AND chat_id='__coupon_input__' AND status='leased' AND lease_token=? AND lease_spider=? AND lease_until>?").bind(data.id,data.lease_token,spider.id,now).first<{url:string;message_id:number}>();
  if(!lease)return response({error:'Reserva inválida'},409);
  const key=/^https:\/\/manager\.descontobom\.com\/coupon-input\/([0-9a-f-]+)$/.exec(lease.url)?.[1];
  if(!key || !env.CATEGORY_MEDIA)return response({error:'Conteúdo indisponível'},503);
  if(data.action==='coupon_input_get') { const obj=await env.CATEGORY_MEDIA.get(`coupon-input/${key}`); if(!obj)return response({error:'Conteúdo não encontrado'},404); const payload=await obj.json() as {text?:string}; return response({text:(payload.text||'').replace(couponDestinationPattern,'[destino do cupom informado separadamente]')}); }
  const c=data.coupon||{}, text=(x:unknown,n:number)=>typeof x==='string'?x.trim().slice(0,n):'', code=text(c.code,100).toUpperCase(), address=text(c.url,2048);
  let url:URL;try{url=new URL(address)}catch{return response({error:'Link do cupom não identificado'},400)}
  if(!/^[A-Z0-9_-]{2,100}$/.test(code) || url.protocol!=='https:' || url.username || url.password || !['bit.ly','meli.la','lista.mercadolivre.com.br','www.mercadolivre.com.br'].includes(url.hostname))return response({error:'Código ou link inválido'},400);
  const source=await env.CATEGORY_MEDIA.get(`coupon-input/${key}`); if(!source)return response({error:'Conteúdo não encontrado'},404);
  const original=await source.json() as {text?:string}; const raw=original.text||'';
  if(!raw.toUpperCase().includes(code) || !extractLinks({text:raw}).includes(address))return response({error:'Código ou link não encontrado na mensagem original'},400);
  const destination=couponDestinationPattern.exec(raw)?.[1]?.replace(/[.,!?;:)\]}]+$/,'') || '';
  const redirect=destination && destination!==address && extractLinks({text:raw}).includes(destination) ? destination : '';
  const expiration=text(c.expiration,500), expires=/^\d{4}-\d{2}-\d{2}$/.test(expiration)&&!Number.isNaN(Date.parse(expiration+'T23:59:59Z'))?expiration:null;
  const coupon=await env.CATALOG_DB.prepare(`INSERT INTO coupons(store_domain,code,title,discount,minimum_purchase,maximum_discount,expiration_description,expires_at,usage_conditions,source,source_url,first_seen_at,last_seen_at,eligibility_type,redirect_url,status) VALUES('mercadolivre.com',?,?,?,?,?,?,?,?,'manual',?,?,?,'specific',?,'active') ON CONFLICT(store_domain,code) DO UPDATE SET title=excluded.title,discount=excluded.discount,minimum_purchase=excluded.minimum_purchase,maximum_discount=excluded.maximum_discount,expiration_description=excluded.expiration_description,expires_at=excluded.expires_at,usage_conditions=excluded.usage_conditions,source_url=excluded.source_url,last_seen_at=excluded.last_seen_at,eligibility_type='specific',redirect_url=excluded.redirect_url,status='active' WHERE coupons.status='disabled' RETURNING id,status`).bind(code,text(c.title,500),text(c.discount,500),text(c.minimum,500),text(c.maximum,500),expiration,expires,text(c.conditions,5000),address,now,now,redirect).first<{id:number;status:string}>();
  if(!coupon) {
   const done=await env.DB.prepare("UPDATE telegram_source_queue SET status='done',error='Cupom já ativo ou em revisão; envio ignorado',completed_at=?,lease_token=NULL,lease_spider=NULL,lease_until=NULL WHERE id=? AND lease_token=? AND lease_spider=?").bind(now,data.id,data.lease_token,spider.id).run();
   if(!done.meta.changes)return response({error:'Reserva expirada'},409);
   await env.CATEGORY_MEDIA.delete(`coupon-input/${key}`).catch(()=>{});
   return response({ok:true,ignored:true});
  }
  try {await env.DB.batch([env.DB.prepare("INSERT INTO telegram_source_queue(chat_id,message_id,url,created_at,status) VALUES(?,?,?,?,'pending')").bind(`__coupon_list__:${coupon.id}`,lease.message_id,address,now),env.DB.prepare("UPDATE telegram_source_queue SET status='done',completed_at=?,lease_token=NULL,lease_spider=NULL,lease_until=NULL WHERE id=? AND lease_token=? AND lease_spider=?").bind(now,data.id,data.lease_token,spider.id)]);}catch{if(coupon.status==='active')await env.CATALOG_DB.prepare("UPDATE coupons SET status='disabled' WHERE id=? AND status='active'").bind(coupon.id).run();return response({error:'Não foi possível enfileirar a lista; confira se já foi enviada'},409)}
  await env.CATEGORY_MEDIA.delete(`coupon-input/${key}`).catch(()=>{});
  return response({ok:true,coupon_id:coupon.id});
 }
 if(data.action==='coupon_discovered' && Number.isSafeInteger(data.id) && idPattern.test(data.lease_token||'') && Array.isArray(data.urls) && data.urls.length>0 && data.urls.length<=10) {
  const lease=await env.DB.prepare("SELECT chat_id,message_id FROM telegram_source_queue WHERE id=? AND status='leased' AND lease_token=? AND lease_spider=?").bind(data.id,data.lease_token,spider.id).first<{chat_id:string;message_id:number}>();
  const match=/^__coupon_list__:(\d+)$/.exec(lease?.chat_id||''); if(!match)return response({error:'Reserva inválida'},409);
  const urls=[...new Set(data.urls)] as unknown[];
  if(urls.some(x=>{if(typeof x!=='string'||x.length>2048)return true;try{const u=new URL(x);return u.protocol!=='https:'||!(u.hostname==='mercadolivre.com.br'||u.hostname.endsWith('.mercadolivre.com.br'))||!/MLBU?[-_]?\d+/i.test(x)}catch{return true}})) return response({error:'Produto inválido'},400);
  const inserts=urls.map(url=>env.DB.prepare("INSERT OR IGNORE INTO telegram_source_queue(chat_id,message_id,url,created_at,status) VALUES(?,?,?,?,'pending')").bind(`__coupon_product__:${match[1]}`,lease!.message_id,url,now));
  const complete=env.DB.prepare("UPDATE telegram_source_queue SET status='done',completed_at=?,lease_token=NULL,lease_spider=NULL,lease_until=NULL WHERE id=? AND lease_token=? AND lease_spider=?").bind(now,data.id,data.lease_token,spider.id);
  try { const results=await env.DB.batch([...inserts,complete]); if(!results.at(-1)?.meta.changes)return response({error:'Reserva expirada'},409); } catch { return response({error:'Um produto já está na fila; confira antes de tentar novamente'},409); }
  return response({ok:true,queued:urls.length});
 }
 if(data.action==='extension_handoff' && Number.isSafeInteger(data.id) && Number.isSafeInteger(data.extension_id) && data.extension_id>0 && idPattern.test(data.lease_token||'')) {
  const capture=await env.DB.prepare('SELECT id FROM discount_queue WHERE id=?').bind(data.extension_id).first();
  if(!capture)return response({error:'Envio da extensão não encontrado'},404);
  const updated=await env.DB.prepare("UPDATE telegram_source_queue SET status='delegated',error=?,lease_token=NULL,lease_spider=NULL,lease_until=NULL WHERE id=? AND status='leased' AND lease_token=? AND lease_spider=?").bind('extension:'+data.extension_id,data.id,data.lease_token,spider.id).run();
  return updated.meta.changes?response({ok:true}):response({error:'Reserva inválida'},409);
 }
 if(data.action==='finish' && Number.isSafeInteger(data.id) && idPattern.test(data.lease_token||'') && ['done','failed'].includes(data.status)) {
  let siteUrl='';
  if(data.status==='done' && typeof data.site_url==='string') { try {const parsed=new URL(data.site_url);if(parsed.protocol==='https:' && parsed.hostname==='descontobom.com' && parsed.pathname.startsWith('/promocao/')) siteUrl=parsed.toString();}catch{} }
  const queued=await env.DB.prepare("SELECT chat_id,url FROM telegram_source_queue WHERE id=? AND status='leased' AND lease_token=? AND lease_spider=?").bind(data.id,data.lease_token,spider.id).first<{chat_id:string;url:string}>();
  const coupon=/^__coupon_product__:(\d+)$/.exec(queued?.chat_id||'');
  if(coupon && data.status==='done') {
   if(!siteUrl)return response({error:'A publicação não informou sua URL'},409);
   const slug=decodeURIComponent(new URL(siteUrl).pathname.slice('/promocao/'.length));
   const product=await env.CATALOG_DB.prepare('SELECT product_id FROM publishings WHERE slug=? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1').bind(slug).first<{product_id:string}>();
   if(!product)return response({error:'Produto publicado não encontrado no catálogo'},409);
   await env.CATALOG_DB.prepare('INSERT OR IGNORE INTO coupon_products(coupon_id,product_id,source_url,discovered_at) VALUES(?,?,?,?)').bind(Number(coupon[1]),product.product_id,queued!.url,now).run();
  }
  const lease="id=? AND status='leased' AND lease_token=? AND lease_spider=?";
  const [notice,result]=await env.DB.batch([
   env.DB.prepare(`INSERT INTO telegram_source_notices(queue_id,status,site_url,error) SELECT id,CASE WHEN chat_id='__manager__' OR chat_id LIKE '__coupon_%' OR chat_id LIKE '__ext__:%' THEN 'internal' ELSE 'pending' END,?,NULL FROM telegram_source_queue WHERE ${lease} ON CONFLICT(queue_id) DO UPDATE SET status=excluded.status,site_url=excluded.site_url,error=NULL`).bind(siteUrl,data.id,data.lease_token,spider.id),
   env.DB.prepare(`UPDATE telegram_source_queue SET status=?,error=?,completed_at=?,lease_token=NULL,lease_spider=NULL,lease_until=NULL WHERE ${lease}`).bind(data.status,String(data.error||'').slice(0,500),now,data.id,data.lease_token,spider.id)
  ]);
  if(!result.meta.changes || !notice.meta.changes)return response({error:'Item não está sob esta reserva'},409);
  const notified=await sendNotice(env,data.id);
  return response({ok:true,notified});
 }
 return response({error:'Dados inválidos'},400);
}
/** Finaliza em segundo plano os envios já entregues à extensão, sem prender o tablet. */
export async function reconcileExtensionHandoffs(env:Env):Promise<void> {
 const rows=await env.DB.prepare("SELECT q.id,q.chat_id,q.url,q.error AS marker,d.status,d.error,d.site_url FROM telegram_source_queue q JOIN discount_queue d ON q.error='extension:'||d.id WHERE q.status='delegated' AND d.status IN ('done','failed') LIMIT 50").all<{id:number;chat_id:string;url:string;marker:string;status:string;error:string|null;site_url:string|null}>();
 for(const row of rows.results) {
  try {
   let status=row.status, error=row.error||'', siteUrl=row.site_url||'';
   if(status==='done') {
    try { const u=new URL(siteUrl); if(u.protocol!=='https:' || u.hostname!=='descontobom.com' || !u.pathname.startsWith('/promocao/')) throw new Error(); }
    catch { status='failed'; error='Publicação sem URL válida'; siteUrl=''; }
   }
   const coupon=/^__coupon_product__:(\d+)$/.exec(row.chat_id);
   if(coupon && status==='done') {
    const slug=decodeURIComponent(new URL(siteUrl).pathname.slice('/promocao/'.length));
    const product=await env.CATALOG_DB.prepare('SELECT product_id FROM publishings WHERE slug=? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1').bind(slug).first<{product_id:string}>();
    if(!product) { status='failed'; error='Produto publicado não encontrado no catálogo'; siteUrl=''; }
    else await env.CATALOG_DB.prepare('INSERT OR IGNORE INTO coupon_products(coupon_id,product_id,source_url,discovered_at) VALUES(?,?,?,?)').bind(Number(coupon[1]),product.product_id,row.url,new Date().toISOString()).run();
   }
   const internal=row.chat_id==='__manager__'||row.chat_id.startsWith('__coupon_')||row.chat_id.startsWith('__ext__:');
   const [updated]=await env.DB.batch([
    env.DB.prepare("UPDATE telegram_source_queue SET status=?,error=?,completed_at=? WHERE id=? AND status='delegated' AND error=?").bind(status,error.slice(0,500),new Date().toISOString(),row.id,row.marker),
    env.DB.prepare("INSERT INTO telegram_source_notices(queue_id,status,site_url,error) SELECT id,?,?,NULL FROM telegram_source_queue WHERE id=? AND status='delegated' AND error=? ON CONFLICT(queue_id) DO UPDATE SET status=excluded.status,site_url=excluded.site_url,error=NULL").bind(internal?'internal':'pending',siteUrl,row.id,row.marker)
   ].reverse());
   // A primeira operação do batch cria o aviso enquanto a reserva ainda está delegada.
   if(updated.meta.changes && !internal) await sendNotice(env,row.id);
  } catch(e) { console.error('Falha ao concluir envio delegado',row.id,e); }
 }
}
export async function telegramSourcePage(req:Request,env:Env,headers:Record<string,string>):Promise<Response> {
 const url=new URL(req.url), back='/fontes/telegram';
 if(req.method==='POST') {
  if(req.headers.get('Origin')!==url.origin)return new Response('Origem inválida',{status:403,headers});
  const form=await req.formData(), action=String(form.get('action')||'');
  if(action==='retry') { const id=Number(form.get('id'));if(!Number.isSafeInteger(id)||id<1)return new Response('Item inválido',{status:400,headers});await env.DB.prepare("UPDATE telegram_source_queue SET status='pending',error=NULL,completed_at=NULL WHERE id=? AND status='failed' AND NOT EXISTS (SELECT 1 FROM telegram_source_queue q WHERE q.url=telegram_source_queue.url AND q.status IN ('pending','leased'))").bind(id).run();return Response.redirect(new URL(back,url).toString(),303); }
  if(action==='retry-notice') { const id=Number(form.get('id'));if(!Number.isSafeInteger(id)||id<1)return new Response('Item inválido',{status:400,headers});await sendNotice(env,id);return Response.redirect(new URL(back,url).toString(),303); }
  if(action==='save') {
   const chat=String(form.get('chat_id')||'').trim(),token=String(form.get('token')||'').trim(), old=await config(env.DB);
   if(!/^-\d{5,20}$/.test(chat) || (!token && !old) || token.length>500)return new Response('Informe o ID numérico do grupo e o token do bot.',{status:400,headers});
   if(!env.SETTINGS_ENCRYPTION_KEY)return new Response('Criptografia indisponível',{status:503,headers});
   const credential=token||await decrypt(old!.token,env.SETTINGS_ENCRYPTION_KEY);
   const info=await fetch(`https://api.telegram.org/bot${credential}/getWebhookInfo`).then(r=>r.json()) as any;
   const expected=`${url.origin}/api/telegram/source`;
   if(!info?.ok)return new Response('Não foi possível consultar o bot no Telegram.',{status:400,headers});
   if(info.result?.url && info.result.url!==expected)return new Response('Este bot já possui um webhook configurado. Use um bot separado para não interromper a integração existente.',{status:409,headers});
   const secret=token ? crypto.randomUUID() : (old?.secret||crypto.randomUUID());
   const reg=await fetch(`https://api.telegram.org/bot${credential}/setWebhook`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:expected,secret_token:secret,allowed_updates:['message']})}).then(r=>r.json()) as any;
   if(!reg?.ok)return new Response('Não foi possível configurar o webhook do bot.',{status:502,headers});
   await env.DB.prepare('INSERT INTO telegram_source(id,chat_id,secret,token,enabled) VALUES(1,?,?,?,1) ON CONFLICT(id) DO UPDATE SET chat_id=excluded.chat_id,secret=excluded.secret,token=excluded.token,enabled=1').bind(chat,secret,await encrypt(credential,env.SETTINGS_ENCRYPTION_KEY)).run();
   return Response.redirect(new URL(back+'?salvo=1',url).toString(),303);
  }
  if(action==='toggle') {await env.DB.prepare('UPDATE telegram_source SET enabled=? WHERE id=1').bind(form.get('enabled')==='1'?1:0).run();return Response.redirect(new URL(back,url).toString(),303);}
  return new Response('Ação inválida',{status:400,headers});
 }
 if(req.method!=='GET')return new Response('Método não permitido',{status:405,headers});
 const [conf, rows]=await Promise.all([config(env.DB),env.DB.prepare("SELECT q.id,q.url,q.status,q.error,q.created_at,q.attempts,n.status AS notice_status,n.error AS notice_error FROM telegram_source_queue q LEFT JOIN telegram_source_notices n ON n.queue_id=q.id WHERE q.chat_id<>'__manager__' AND q.chat_id NOT LIKE '__ext__:%' ORDER BY q.id DESC LIMIT 100").all<{id:number;url:string;status:string;error:string;created_at:string;attempts:number;notice_status:string|null;notice_error:string|null}>()]);
 const statusLabels:Record<string,string>={pending:'Aguardando',leased:'Em processamento',delegated:'Enviado ao Manager',done:'Publicado',failed:'Falhou'};
 const queueItems=rows.results.map(x=>{
  let host='Link recebido',address=x.url,link='';
  try { const parsed=new URL(x.url); if(['http:','https:'].includes(parsed.protocol)) { host=parsed.hostname.replace(/^www\./,''); address=parsed.hostname+parsed.pathname; link=x.url; } } catch { /* mantém o texto sem link */ }
  const date=new Date(x.created_at); const time=Number.isNaN(date.getTime())?'Data indisponível':new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}).format(date);
  return `<article class="queue-item"><div class="queue-top"><span class="queue-status queue-${esc(x.status)}">${esc(statusLabels[x.status]||x.status)}</span><time datetime="${esc(x.created_at)}">${esc(time)} · Brasília</time></div><div class="queue-content"><div class="queue-icon" aria-hidden="true">↗</div><div class="queue-link"><strong>${esc(host)}</strong><span title="${esc(x.url)}">${esc(address)}</span></div>${link?`<a class="queue-open" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Abrir link ↗</a>`:''}</div>${x.error?`<p class="queue-error">${esc(x.error)}</p>`:''}${x.notice_status==='failed'?`<p class="queue-error">Aviso ao grupo não enviado: ${esc(x.notice_error||'falha no Telegram')}</p><form method="post"><input type="hidden" name="action" value="retry-notice"><input type="hidden" name="id" value="${x.id}"><button>Reenviar aviso</button></form>`:x.notice_status==='sent'?'<p class="queue-notice">Aviso enviado ao grupo</p>':''}${x.status==='failed'?`<form method="post"><input type="hidden" name="action" value="retry"><input type="hidden" name="id" value="${x.id}"><button>Tentar novamente</button></form>`:''}</article>`;
 }).join('');
 const body=`<a href="/fontes">← Fontes</a><h1>Fonte: grupo do Telegram</h1><p>Mensagens com links entram na fila; uma Spider conectada processa cada item.</p>${url.searchParams.has('salvo')?'<p>Configuração salva.</p>':''}<section class="card telegram-card"><h2>Configuração</h2><p>Crie um bot separado no @BotFather, adicione-o ao grupo privado e desative o modo de privacidade ou torne-o administrador. Informe o ID numérico do grupo.</p><form method="post" class="telegram-form"><input type="hidden" name="action" value="save"><label>ID do grupo <input required name="chat_id" value="${esc(conf?.chat_id||'')}" placeholder="-100…"></label><label>Token do bot <input type="password" name="token" ${conf?'':'required'} autocomplete="new-password" placeholder="${conf?'Deixe vazio para manter':'Token do BotFather'}"></label><button>Salvar e conectar</button></form>${conf?`<form method="post"><input type="hidden" name="action" value="toggle"><input type="hidden" name="enabled" value="${conf.enabled?'0':'1'}"><button>${conf.enabled?'Pausar':'Ativar'}</button></form>`:''}</section><section class="card telegram-card"><h2>Fila</h2><p>Links enviados pelo grupo, do mais recente ao mais antigo.</p>${queueItems||'<div class="queue-empty">Nenhum link recebido ainda.</div>'}</section>`;
 return new Response(adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fonte Telegram</title><style>
.queue-item{border:1px solid #e9e5ef;border-radius:12px;padding:16px;margin-top:12px}.queue-top{display:flex;justify-content:space-between;align-items:center;gap:10px}.queue-top time{color:#756d80;font-size:12px}.queue-status{display:inline-flex;border-radius:99px;padding:4px 10px;background:#f2eff8;color:#62449c;font-size:12px;font-weight:700}.queue-pending{background:#fff3df;color:#8b5905}.queue-leased{background:#e9f1ff;color:#275da8}.queue-done{background:#e7f6ee;color:#187044}.queue-failed{background:#fff0f1;color:#a32134}.queue-content{display:flex;align-items:center;gap:12px;margin-top:14px;min-width:0}.queue-icon{display:grid;place-items:center;flex:none;width:38px;height:38px;border-radius:10px;background:#f3edfc;color:#7131d8;font-size:20px}.queue-link{display:grid;gap:3px;min-width:0;flex:1}.queue-link span{font-size:12px;color:#756d80;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.queue-open{font-size:13px;font-weight:700;white-space:nowrap}.queue-notice{font-size:12px;color:#187044;margin:10px 0 0}.queue-error{color:#a32134;font-size:13px}.queue-empty{padding:22px;border:1px dashed #ddd6e8;border-radius:10px;color:#756d80}.telegram-card{padding:24px;margin:20px 0}.telegram-form{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:end;margin:20px 0}.telegram-form label{display:grid;gap:6px;font-size:13px;font-weight:650}.telegram-form input{width:100%;padding:11px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}.telegram-form button{justify-self:start}@media(max-width:700px){.telegram-form{grid-template-columns:1fr}.queue-content{flex-wrap:wrap}.queue-open{margin-left:50px}}
</style></head><body><header></header><main>${body}</main></body></html>`,'sources'),{headers});
}
