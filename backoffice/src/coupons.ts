import { adminify, publicationTabs } from './admin';
import { renderCouponDetail } from './coupon-detail';
import { couponList } from './coupon-list';
import { splitCouponMessages } from './coupon-message';
interface Env { DB: D1Database; CATALOG_DB: D1Database; CATEGORY_MEDIA?: R2Bucket }
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const validRedirect=(value:string)=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password}catch{return false}};
const json = (body: object, status = 200) => Response.json(body, {status,headers:{'Cache-Control':'no-store'}});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const digest = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('');
const str = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0,max) : '';
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR');
export function matchesCouponBadWords(c: Record<string,unknown>, words: string[]): boolean {
  const text=normalize([c.codigo,c.titulo,c.descricao,c.restricoes,c.source_title,c.source_description].filter((x):x is string=>typeof x==='string').join('\n'));
  return words.some(word => { const term=normalize(word.trim()); return !!term && text.includes(term); });
}
export function validCouponUrl(url: string): boolean {
  try { const u=new URL(url); return u.protocol === 'https:' && ['cuponomia.com.br','www.cuponomia.com.br'].includes(u.hostname) && !u.username && !u.password; } catch { return false; }
}
export async function ingestCoupons(request: Request, env: Env) {
  if(request.method !== 'POST') return json({error:'Método não permitido'},405);
  const key=request.headers.get('x-api-key') || '';
  if(!uuid.test(key)) return json({error:'Chave inválida'},401);
  const spider=await env.DB.prepare('SELECT id,enabled FROM spiders WHERE key_hash=?').bind(await digest(key.toLowerCase())).first<{id:string;enabled:number}>();
  if(!spider || !spider.enabled) return json({error:'Spider inválida ou desativada'},403);
  const raw=await request.text(); if(new TextEncoder().encode(raw).length>65536) return json({error:'Lote muito grande'},413);
  let body: {source?:unknown;url?:unknown;store_domain?:unknown;cupons?:unknown}; try { body=JSON.parse(raw); } catch { return json({error:'JSON inválido'},400); }
  if(body.source !== 'cuponomia' || typeof body.url !== 'string' || !validCouponUrl(body.url) || !Array.isArray(body.cupons) || !body.cupons.length || body.cupons.length>10) return json({error:'Fonte ou lote inválido'},400);
  const source=await env.DB.prepare('SELECT u.store_domain FROM source_urls u JOIN sources s ON s.name=u.source JOIN stores st ON st.domain=u.store_domain WHERE u.source=? AND u.url=? AND u.enabled=1 AND s.enabled=1').bind(body.source,body.url).first<{store_domain:string}>();
  if(!source?.store_domain || body.store_domain !== source.store_domain) return json({error:'Loja não configurada ou alterada para este endereço'},409);
  const settings=await env.DB.prepare('SELECT value FROM app_settings WHERE key=?').bind('couponBadWords').first<{value:string}>();
  let badWords: string[]=[];
  try { const parsed:unknown=JSON.parse(settings?.value || '[]'); if (!Array.isArray(parsed) || parsed.some(x=>typeof x!=='string')) throw new Error('invalid'); badWords=parsed; } catch { return json({error:'Configuração de palavras inválida'},503); }
  const store=source.store_domain; const now=new Date().toISOString(); const statements:D1PreparedStatement[]=[]; const ignoredCodes:string[]=[];
  for(const v of body.cupons) {
    if(!v || typeof v !== 'object' || Array.isArray(v)) return json({error:'Cupom inválido'},400);
    const c=v as Record<string,unknown>, code=str(c.codigo,100).toUpperCase();
    if(!/^[A-Z0-9_-]{2,100}$/.test(code)) return json({error:'Código inválido'},400);
    if(badWords.length && (typeof c.source_title !== 'string' || typeof c.source_description !== 'string')) return json({error:'Atualize a Spider para aplicar as Bad Words ao texto original'},409);
    if(matchesCouponBadWords(c,badWords)){ignoredCodes.push(code);continue;}
    const validity=str(c.validade,500); const expires=/^\d{4}-\d{2}-\d{2}$/.test(validity) && !Number.isNaN(Date.parse(validity+'T23:59:59Z')) ? validity : null;
    statements.push(env.CATALOG_DB.prepare(`INSERT INTO coupons(store_domain,code,title,description,discount,minimum_purchase,maximum_discount,expiration_description,expires_at,usage_conditions,source_status,source,source_url,source_data,first_seen_at,last_seen_at,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active') ON CONFLICT(store_domain,code) DO UPDATE SET title=excluded.title,description=excluded.description,discount=excluded.discount,minimum_purchase=excluded.minimum_purchase,maximum_discount=excluded.maximum_discount,expiration_description=excluded.expiration_description,expires_at=excluded.expires_at,usage_conditions=excluded.usage_conditions,source_status=excluded.source_status,source=excluded.source,source_url=excluded.source_url,source_data=excluded.source_data,last_seen_at=excluded.last_seen_at,status='active' WHERE coupons.status='disabled'`).bind(store,code,str(c.titulo,500),str(c.descricao,5000),str(c.desconto,500),str(c.compra_minima,500),str(c.desconto_maximo,500),validity,expires,str(c.restricoes,5000),str(c.situacao,1000),'cuponomia',body.url,JSON.stringify(c),now,now));
  }
  if(statements.length) await env.CATALOG_DB.batch(statements); return json({ok:true,accepted:statements.length,ignored:ignoredCodes.length,ignored_codes:ignoredCodes});
}
export async function couponsPage(request: Request, env: Env, headers: Record<string,string>) {
  const detailId = /^\/publicacoes\/cupons\/(\d+)$/.exec(new URL(request.url).pathname)?.[1];
  if (detailId) {
    const id = Number(detailId);
    if (!Number.isSafeInteger(id) || id <= 0) return new Response('Cupom inválido', {status:400,headers});
    if (request.method === 'POST') {
      if (request.headers.get('Origin') !== new URL(request.url).origin) return new Response('Origem inválida',{status:403,headers});
      const form=await request.formData();
      if(form.get('action')==='retry') {
        const queueId=Number(form.get('queue_id')); if(!Number.isSafeInteger(queueId)||queueId<=0)return new Response('Item inválido',{status:400,headers});
        await env.DB.prepare("UPDATE telegram_source_queue SET status='pending',error=NULL,completed_at=NULL WHERE id=? AND chat_id IN (?,?) AND status='failed' AND NOT EXISTS(SELECT 1 FROM telegram_source_queue q WHERE q.url=telegram_source_queue.url AND q.status IN ('pending','leased'))").bind(queueId,`__coupon_list__:${id}`,`__coupon_product__:${id}`).run();
        return new Response(null,{status:303,headers:{Location:`/publicacoes/cupons/${id}`,'Cache-Control':'no-store'}});
      }
      const type=String(form.get('eligibility_type')||'');
      if (!['general','specific'].includes(type)) return new Response('Tipo inválido',{status:400,headers});
      const title=str(form.get('title'),500), discount=str(form.get('discount'),500), minimum=str(form.get('minimum_purchase'),500), maximum=str(form.get('maximum_discount'),500), expiration=str(form.get('expiration_description'),500), conditions=str(form.get('usage_conditions'),5000);
      const redirect=str(form.get('redirect_url'),2048); if(redirect && !validRedirect(redirect)) return new Response('URL de destino inválida',{status:400,headers});
      const expires=/^\d{4}-\d{2}-\d{2}$/.test(expiration) && !Number.isNaN(Date.parse(expiration+'T23:59:59Z')) ? expiration : null;
      await env.CATALOG_DB.prepare('UPDATE coupons SET eligibility_type=?,title=?,discount=?,minimum_purchase=?,maximum_discount=?,expiration_description=?,expires_at=?,usage_conditions=?,redirect_url=? WHERE id=?').bind(type,title,discount,minimum,maximum,expiration,expires,conditions,redirect,id).run();
      return new Response(null,{status:303,headers:{Location:`/publicacoes/cupons/${id}`,'Cache-Control':'no-store'}});
    }
    if (request.method !== 'GET') return new Response('Método não permitido',{status:405,headers});
    const coupon=await env.CATALOG_DB.prepare('SELECT id,code,title,store_domain,discount,minimum_purchase,maximum_discount,expiration_description,usage_conditions,eligibility_type,status,redirect_url FROM coupons WHERE id=?').bind(id).first<Record<string,string>>();
    if (!coupon) return new Response('Cupom não encontrado',{status:404,headers});
    const products=await env.CATALOG_DB.prepare(`SELECT p.id,p.name,p.picture,p.discounted_price,cl.slug,cp.discovered_at FROM coupon_products cp JOIN products p ON p.id=cp.product_id LEFT JOIN catalog_latest cl ON cl.product_id=p.id WHERE cp.coupon_id=? ORDER BY cp.discovered_at DESC,p.id`).bind(id).all<Record<string,string>>();
    const jobs=await env.DB.prepare("SELECT id,chat_id,url,status,error,lease_until FROM telegram_source_queue WHERE chat_id IN (?,?) ORDER BY id DESC LIMIT 30").bind(`__coupon_list__:${id}`,`__coupon_product__:${id}`).all<Record<string,string>>();
    const detail=renderCouponDetail(coupon,products.results,jobs.results);
    return new Response(adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(coupon.code)} | Cupons</title><style>${detail.css}</style></head><body><header></header><main>${detail.html}</main></body></html>`,'publications'),{headers});
  }
  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== new URL(request.url).origin) return new Response('Origem inválida',{status:403,headers});
    const form=await request.formData();
    if (form.get('action') === 'submit-coupon-input') {
      const message=form.get('message'); if(typeof message==='string' && message.length>12000) return new Response('Mensagem muito longa; envie até 12.000 caracteres por vez.',{status:400,headers});
      const text=str(message,12000);
      if(!text) return new Response('Envie uma mensagem.',{status:400,headers});
      if(!env.CATEGORY_MEDIA) return new Response('Armazenamento indisponível.',{status:503,headers});
      let messages:string[]; try { messages=splitCouponMessages(text); } catch(e) {return new Response(e instanceof Error ? e.message : 'Mensagem inválida',{status:400,headers});}
      const keys=messages.map(()=>crypto.randomUUID()),now=new Date().toISOString(),uploaded:string[]=[];
      try {
        for(let i=0;i<messages.length;i++){await env.CATEGORY_MEDIA.put(`coupon-input/${keys[i]}`,JSON.stringify({text:messages[i]}));uploaded.push(keys[i]);}
        await env.DB.batch(keys.map((key,i)=>env.DB.prepare("INSERT INTO telegram_source_queue(chat_id,message_id,url,created_at,status) VALUES(?,?,?,?,'pending')").bind('__coupon_input__',Date.now()*1000+(crypto.getRandomValues(new Uint32Array(1))[0]%1000),`https://manager.descontobom.com/coupon-input/${key}`,now)));
      } catch(e) {await Promise.allSettled(uploaded.map(key=>env.CATEGORY_MEDIA!.delete(`coupon-input/${key}`)));throw e;}
      return new Response(null,{status:303,headers:{Location:'/publicacoes/cupons?enviado=1','Cache-Control':'no-store'}});
    }
    if (form.get('action') === 'create-list') {
      const code=str(form.get('code'),100).toUpperCase(), title=str(form.get('title'),500), discount=str(form.get('discount'),500), minimum=str(form.get('minimum_purchase'),500), maximum=str(form.get('maximum_discount'),500), expiration=str(form.get('expiration_description'),500), conditions=str(form.get('usage_conditions'),5000), address=str(form.get('url'),2048);
      const redirect=str(form.get('redirect_url'),2048); if(redirect && !validRedirect(redirect)) return new Response('URL de destino inválida',{status:400,headers});
      let url:URL; try { url=new URL(address); } catch { return new Response('URL inválida',{status:400,headers}); }
      if(!/^[A-Z0-9_-]{2,100}$/.test(code) || url.protocol!=='https:' || url.username || url.password || !['bit.ly','meli.la','lista.mercadolivre.com.br','www.mercadolivre.com.br'].includes(url.hostname)) return new Response('Cupom ou endereço inválido',{status:400,headers});
      const now=new Date().toISOString(); const expires=/^\d{4}-\d{2}-\d{2}$/.test(expiration) && !Number.isNaN(Date.parse(expiration+'T23:59:59Z')) ? expiration : null;
      const coupon=await env.CATALOG_DB.prepare(`INSERT INTO coupons(store_domain,code,title,discount,minimum_purchase,maximum_discount,expiration_description,expires_at,usage_conditions,source,source_url,first_seen_at,last_seen_at,eligibility_type,redirect_url,status) VALUES('mercadolivre.com',?,?,?,?,?,?,?,?,'manual',?,?,?,'specific',?,'active') ON CONFLICT(store_domain,code) DO UPDATE SET title=excluded.title,discount=excluded.discount,minimum_purchase=excluded.minimum_purchase,maximum_discount=excluded.maximum_discount,expiration_description=excluded.expiration_description,expires_at=excluded.expires_at,usage_conditions=excluded.usage_conditions,source_url=excluded.source_url,last_seen_at=excluded.last_seen_at,eligibility_type='specific',redirect_url=excluded.redirect_url,status='active' WHERE coupons.status='disabled' RETURNING id,status`).bind(code,title,discount,minimum,maximum,expiration,expires,conditions,address,now,now,redirect).first<{id:number;status:string}>();
      if(!coupon) { const existing=await env.CATALOG_DB.prepare("SELECT id FROM coupons WHERE store_domain='mercadolivre.com' AND code=?").bind(code).first<{id:number}>(); return new Response(null,{status:303,headers:{Location:existing?`/publicacoes/cupons/${existing.id}`:'/publicacoes/cupons','Cache-Control':'no-store'}}); }
      const messageId=Date.now()*1000+crypto.getRandomValues(new Uint32Array(1))[0]%1000;
      const queued=await env.DB.prepare("INSERT OR IGNORE INTO telegram_source_queue(chat_id,message_id,url,created_at,status) VALUES(?,?,?,?,'pending')").bind(`__coupon_list__:${coupon.id}`,messageId,address,now).run();
      if(!queued.meta.changes){if(coupon.status==='active')await env.CATALOG_DB.prepare("UPDATE coupons SET status='disabled' WHERE id=? AND status='active'").bind(coupon.id).run();return new Response('Este endereço já está na fila.',{status:409,headers});}
      return new Response(null,{status:303,headers:{Location:`/publicacoes/cupons/${coupon.id}`,'Cache-Control':'no-store'}});
    }
    const id=Number(form.get('id')); const status=String(form.get('status')||'');
    if(!Number.isSafeInteger(id) || id<=0 || !['pending','active','disabled'].includes(status)) return new Response('Dados inválidos',{status:400,headers});
    await env.CATALOG_DB.prepare('UPDATE coupons SET status=? WHERE id=?').bind(status,id).run();
    return new Response(null,{status:303,headers:{Location:'/publicacoes/cupons','Cache-Control':'no-store'}});
  }
  if(request.method !== 'GET') return new Response('Método não permitido',{status:405,headers});
  const rows=await env.CATALOG_DB.prepare('SELECT id,code,store_domain,title,description,discount,minimum_purchase,maximum_discount,expiration_description,usage_conditions,status,last_seen_at,copy_count FROM coupons ORDER BY last_seen_at DESC,id DESC LIMIT 200').all<Record<string,string>>();
  const params=new URL(request.url).searchParams;
  const query=(params.get('q') || '').trim().slice(0,200), status=params.get('situacao') || '';
  const inputJobs=await env.DB.prepare("SELECT id,status,error,created_at FROM telegram_source_queue WHERE chat_id='__coupon_input__' ORDER BY id DESC LIMIT 10").all<Record<string,string>>();
  const list=couponList(rows.results,query,['pending','active','disabled'].includes(status) ? status : '');
  return new Response(adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cupons | Manager</title><style>${list.css}</style></head><body><header></header><main>${list.html.replace('__TABS__',publicationTabs('cupons')).replace('__INPUT_JOBS__',inputJobs.results.map(j=>`<p>Envio #${esc(j.id)} · ${esc(({pending:'Aguardando Spider',leased:'Em processamento',done:'Interpretado',failed:'Falhou'} as Record<string,string>)[j.status]||j.status)}${j.error?' · '+esc(j.error):''}</p>`).join(''))}</main></body></html>`,'publications'),{headers});
}
