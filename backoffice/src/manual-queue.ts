import { adminify } from './admin.ts';
import { couponList, couponSubmission } from './coupon-list.ts';
import { extractManualUrls } from './manual-url-extraction.ts';

interface Env { DB: D1Database; SETTINGS_ENCRYPTION_KEY?: string }
const MANAGER = '__manager__';
export const QUEUE_STATUS_LABELS:Record<string,string> = {pending:'Aguardando Spider',leased:'Em processamento',delegated:'Enviado ao Manager',done:'Publicado',failed:'Falhou'};
const esc = (v:unknown) => String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));

/** Aceita um único endereço público sem alterar parâmetros ou variações de produto. */
export function validManualUrl(value:string):boolean {
 if (!value || value.length>2048 || /[\s<>"']/.test(value)) return false;
 try {const u=new URL(value);const h=u.hostname.toLowerCase();return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password&&h.includes('.')&&!/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/i.test(h)&&!/^172\.(1[6-9]|2\d|3[01])\./.test(h)} catch{return false}
}

export function submissionWidget(result='', onPage=false, value='', error=''):string {
 const flash=result==='enviado'?'O link entrou na fila e será processado por uma Spider conectada.':result==='duplicado'?'Esse link já está aguardando ou em processamento.':/^lote-\d+-\d+$/.test(result)?`Enviadas ${result.split('-')[1]} ofertas; ${result.split('-')[2]} já estavam na fila.`:'';
 return `<section class="panel manual-submit"><div class="manual-icon" aria-hidden="true">↗</div><div class="manual-content"><div class="manual-kicker">Envio rápido</div><h2>Publicar uma promoção</h2><p class="sub">Cole uma mensagem com um ou mais links de ofertas. A IA identifica os links e a Spider processa cada um.</p>${flash?`<p class="manual-flash" role="status">${esc(flash)}</p>`:''}${error?`<p class="submitted-error" role="alert">${esc(error)}</p>`:''}<form method="post" action="/envios" class="manual-form">${onPage?'<input type="hidden" name="return_to" value="envios">':''}<label class="sr-only" for="manual-offer-url">Mensagem com links das ofertas</label><textarea id="manual-offer-url" name="url" maxlength="50000" rows="4" placeholder="Cole aqui uma mensagem com um ou mais links de ofertas" required>${esc(value)}</textarea><button type="submit">Enviar para a Spider →</button></form>${onPage?'':'<a href="/envios">Acompanhar ofertas enviadas →</a>'}</div></section>`;
}
export const submissionCss = `.manual-submit{display:flex;gap:17px;margin:0 0 22px;padding:22px;background:linear-gradient(115deg,#fff 55%,#f8f3ff);border-color:#e4d9f4}.manual-icon{display:grid;place-items:center;width:44px;height:44px;flex:none;border-radius:12px;background:#efe6fd;color:#7131d8;font-size:24px;font-weight:700}.manual-content{min-width:0;flex:1}.manual-kicker{font-size:11px;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:#7732e3;margin-bottom:5px}.manual-content .sub{margin:5px 0 14px}.manual-form{display:flex;gap:10px;max-width:850px}.manual-form textarea{min-width:0;flex:1;resize:vertical}.manual-form button{align-self:flex-start}.manual-form button{white-space:nowrap}.manual-content>a{display:inline-block;margin-top:13px;font-weight:700;font-size:13px}.manual-flash{margin:0 0 12px;color:#187044;font-size:13px}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}@media(max-width:700px){.manual-submit{padding:17px;gap:12px}.manual-form{flex-direction:column}.manual-form button{width:100%}}`;

/**
 * Põe um link na mesma fila de /envios (chat_id __manager__), de onde uma Spider conectada o retira.
 * Duplicado é a URL que já está aguardando ou em processamento: o índice parcial de telegram_source_queue
 * barra a segunda inserção, e devolvemos o envio que já existe em vez de criar outro.
 */
export async function enqueueManualOffer(db:D1Database,address:string):Promise<{id:number|null;status:string;created_at:string;duplicate:boolean}> {
 // message_id é uma identidade interna; a restrição de URL pendente impede duplicatas concorrentes.
 const insert=async ()=>{
  const messageId=Date.now()*1000+crypto.getRandomValues(new Uint32Array(1))[0]%1000;
  const created=new Date().toISOString();
  const result=await db.prepare("INSERT OR IGNORE INTO telegram_source_queue(chat_id,message_id,url,created_at,status) VALUES(?,?,?,?,'pending')").bind(MANAGER,messageId,address,created).run();
  return result.meta.changes?{id:result.meta.last_row_id==null?null:Number(result.meta.last_row_id),status:'pending',created_at:created,duplicate:false}:null;
 };
 const first=await insert();
 if(first) return first;
 const existing=await db.prepare("SELECT id,status,created_at FROM telegram_source_queue WHERE url=? AND status IN ('pending','leased') ORDER BY id DESC").bind(address).first<{id:number;status:string;created_at:string}>();
 if(existing) return {...existing,duplicate:true};
 // O envio que bloqueava saiu de 'pending'/'leased' entre as duas consultas: agora cabe enfileirar.
 return await insert() ?? {id:null,status:'pending',created_at:new Date().toISOString(),duplicate:true};
}

export async function manualQueuePage(req:Request,env:Env,headers:Record<string,string>):Promise<Response> {
 const url=new URL(req.url);
 if(req.method==='POST') {
  if(req.headers.get('Origin')!==url.origin)return new Response('Origem inválida',{status:403,headers});
  const form=await req.formData();
  if(form.get('action')==='retry') {
   const id=Number(form.get('id'));if(!Number.isSafeInteger(id)||id<1)return new Response('Item inválido',{status:400,headers});
   await env.DB.prepare("UPDATE telegram_source_queue SET status='pending',error=NULL,completed_at=NULL WHERE id=? AND chat_id=? AND status='failed' AND NOT EXISTS (SELECT 1 FROM telegram_source_queue q WHERE q.url=telegram_source_queue.url AND q.status IN ('pending','leased'))").bind(id,MANAGER).run();
   return Response.redirect(new URL('/envios',url).toString(),303);
  }
  const input=String(form.get('url')||'').trim();
  const errorPage=(message:string,status:number)=>new Response(adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Publicação manual</title><style>${submissionCss}.submitted-error{color:#a32134}</style></head><body><header></header><main><h1>Publicação manual</h1>${submissionWidget('',true,input,message)}<a href="/envios">Voltar ao histórico</a></main></body></html>`,'submit'),{status,headers});
  if(!input||input.length>50000)return errorPage('Informe uma mensagem de até 50.000 caracteres.',400);
  if(/^https?:\/\/\S+$/.test(input)&&!validManualUrl(input))return errorPage('Informe uma URL pública válida.',400);
  let addresses:string[];
  try { addresses=validManualUrl(input)?[input]:await extractManualUrls(env,input,validManualUrl); }
  catch(e){return errorPage(e instanceof Error?e.message:'Não foi possível interpretar a mensagem. Nenhuma oferta foi enviada.',502)}
  let sent=0,duplicates=0;
  try { for(const address of addresses){const item=await enqueueManualOffer(env.DB,address);if(item.duplicate)duplicates++;else sent++;} }
  catch {return errorPage(`Falha ao enfileirar. ${sent} oferta(s) já foram enviadas e ${duplicates} já estavam na fila. Reenvie a mensagem para tentar as restantes.`,500)}
  const back=form.get('return_to')==='envios'?'/envios':'/';
  const result=addresses.length===1?(duplicates?'duplicado':'enviado'):`lote-${sent}-${duplicates}`;
  return Response.redirect(new URL(back+'?envio='+result,url).toString(),303);
 }
 if(req.method!=='GET')return new Response('Método não permitido',{status:405,headers});
 const coupons=url.searchParams.get('tipo')==='cupons';
 const tabs=`<nav aria-label="Tipos de publicação manual" style="display:flex;gap:8px;margin:0 0 22px"><a class="button ${coupons?'soft':''}" href="/envios" ${!coupons?'aria-current="page"':''}>Descontos</a><a class="button ${coupons?'':'soft'}" href="/envios?tipo=cupons" ${coupons?'aria-current="page"':''}>Cupons</a></nav>`;
 if(coupons) {
  const jobs=await env.DB.prepare("SELECT id,status,error,created_at FROM telegram_source_queue WHERE chat_id='__coupon_input__' ORDER BY id DESC LIMIT 20").all<{id:number;status:string;error:string|null;created_at:string}>();
  const labels:Record<string,string>={pending:'Aguardando Spider',leased:'Em processamento',done:'Interpretado',failed:'Falhou'};
  const history=jobs.results.map(j=>`<p>Envio #${esc(j.id)} · ${esc(labels[j.status]||j.status)}${j.error?' · '+esc(j.error):''}</p>`).join('');
  const flash=url.searchParams.has('enviado')?'<div class="notice" role="status">Cupom enviado para a Spider.</div>':url.searchParams.has('duplicado')?'<div class="notice" role="status">Cupom já ativo ou em revisão; envio ignorado.</div>':'';
  const body=`<div class="page-heading"><div><div class="page-kicker">Envio manual</div><h1>Publicação manual</h1><p>Envie cupons e acompanhe o processamento pela Spider.</p></div></div>${tabs}${flash}${couponSubmission(history)}<a href="/publicacoes/cupons">Ver cupons cadastrados →</a>`;
  return new Response(adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Publicação manual | Cupons</title><style>${couponList([]).css}</style></head><body><header></header><main>${body}</main></body></html>`,'submit'),{headers});
 }
 const rows=await env.DB.prepare("SELECT q.id,q.url,q.status,q.error,q.created_at,q.lease_until,q.attempts,n.site_url FROM telegram_source_queue q LEFT JOIN telegram_source_notices n ON n.queue_id=q.id WHERE q.chat_id=? ORDER BY q.id DESC LIMIT 200").bind(MANAGER).all<{id:number;url:string;status:string;error:string|null;created_at:string;lease_until:string|null;attempts:number;site_url:string|null}>();
 const labels:Record<string,string>={...QUEUE_STATUS_LABELS,pending:'Aguardando'};
 const items=rows.results.map(r=>{
  let hostname='Link enviado';try{hostname=new URL(r.url).hostname.replace(/^www\./,'')}catch{}
  let link='';try{const u=new URL(r.site_url||'');if(u.protocol==='https:'&&u.hostname==='descontobom.com'&&u.pathname.startsWith('/promocao/')&&!u.username&&!u.password)link=u.href}catch{}
  const date=new Date(r.created_at);const time=Number.isNaN(date.getTime())?'Data indisponível':new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}).format(date);
  const expired=r.status==='leased'&&r.lease_until&&Date.parse(r.lease_until)<Date.now();
  return `<article class="submitted-item"><div class="submitted-head"><span class="submitted-status status-${esc(expired?'pending':r.status)}">${esc(expired?'Aguardando nova tentativa':labels[r.status]||r.status)}</span><time datetime="${esc(r.created_at)}">${esc(time)} · Brasília</time></div><div class="submitted-body"><div class="submitted-arrow" aria-hidden="true">↗</div><div class="submitted-info"><strong>${esc(hostname)}</strong><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer" title="${esc(r.url)}">${esc(r.url)}</a></div>${r.status==='done'&&link?`<a class="button" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Ver oferta publicada ↗</a>`:''}</div>${r.status==='done'&&!link?'<p class="submitted-note">Publicada; link da oferta indisponível.</p>':''}${r.error&&r.status==='failed'?`<p class="submitted-error">${esc(r.error)}</p>`:''}${r.status==='failed'?`<form method="post" action="/envios"><input type="hidden" name="action" value="retry"><input type="hidden" name="id" value="${r.id}"><button class="retry-button">Tentar novamente</button></form>`:''}</article>`;
 }).join('');
 const body=`<div class="page-heading"><div><div class="page-kicker">Envio manual</div><h1>Publicação manual</h1><p>Envie links e acompanhe o processamento das ofertas.</p></div></div>${tabs}${submissionWidget(url.searchParams.get('envio')||'',true)}<div class="notice">Uma Spider conectada busca os links na fila e registra o resultado ao terminar.</div><section class="panel"><div class="submitted-title"><div><h2>Histórico de envios</h2><p class="sub">Até 200 envios recentes.</p></div><a class="button" href="/envios">Atualizar</a></div>${items||'<div class="submitted-empty">Nenhuma oferta enviada pelo Manager ainda.</div>'}</section>`;
 const css=`.submitted-title,.submitted-head,.submitted-body{display:flex;align-items:center;justify-content:space-between;gap:12px}.submitted-title{margin-bottom:14px}.submitted-title .sub{margin-bottom:0}.submitted-item{border:1px solid #e9e5ef;border-radius:12px;padding:16px;margin-top:12px}.submitted-head time{color:#756d80;font-size:12px}.submitted-status{display:inline-flex;border-radius:99px;padding:4px 10px;font-size:12px;font-weight:700;background:#f2eff8;color:#62449c}.status-pending{background:#fff3df;color:#8b5905}.status-leased{background:#e9f1ff;color:#275da8}.status-done{background:#e7f6ee;color:#187044}.status-failed{background:#fff0f1;color:#a32134}.submitted-body{margin-top:14px;justify-content:flex-start}.submitted-arrow{display:grid;place-items:center;flex:none;width:38px;height:38px;border-radius:10px;background:#f3edfc;color:#7131d8;font-size:20px}.submitted-info{display:grid;gap:4px;min-width:0;flex:1}.submitted-info a{font-size:12px;color:#756d80;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.submitted-body .button{white-space:nowrap}.submitted-error{color:#a32134;font-size:13px;margin:12px 0}.submitted-note{font-size:12px;margin:10px 0 0}.retry-button{font-size:12px;margin-top:10px}.submitted-empty{padding:22px;border:1px dashed #ddd6e8;border-radius:10px;color:#756d80}@media(max-width:700px){.submitted-body{flex-wrap:wrap}.submitted-body .button{margin-left:50px}.submitted-head{align-items:flex-start;flex-wrap:wrap}}`;
 return new Response(adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ofertas enviadas | Manager</title><style>${submissionCss}${css}</style></head><body><header></header><main>${body}</main></body></html>`,'submit'),{headers});
}
