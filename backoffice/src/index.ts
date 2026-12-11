import { logStreamScript } from './log-stream';
import { ingest, logsPage, cleanLogs } from './logs';
import { spiders, spiderApi, spiderControl } from './spiders';
import { settings } from './settings';
import { storeSettings, manageSource } from './store-settings';
import { adminify } from './admin';
import { editorScript } from './editor';
import { uiScript } from './ui';
import { uploadImage } from './upload';
import { publications } from './publications';
import { publicationsDashboard } from './dashboard';
interface Env { LOGS_DB: D1Database; CATALOG_DB: D1Database; DB: D1Database; FIREBASE_SERVICE_ACCOUNT?: string; SETTINGS_ENCRYPTION_KEY?: string; BASIC_USER: string; BASIC_PASSWORD: string }
type Store = { domain: string; name: string; enabled: number };
type Source = { name: string; enabled: number };
type SourceUrl = { source: string; url: string; enabled: number; custom: number };
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function auth(request: Request, env: Env) {
  if (!env.BASIC_USER || !env.BASIC_PASSWORD) return false;
  try { const value = request.headers.get('Authorization') || ''; if (!value.startsWith('Basic ')) return false;
    const bytes = Uint8Array.from(atob(value.slice(6)), c => c.charCodeAt(0));
    const supplied = new TextDecoder().decode(bytes); const expected = `${env.BASIC_USER}:${env.BASIC_PASSWORD}`;
    let diff = supplied.length ^ expected.length;
    for (let i=0; i<Math.max(supplied.length, expected.length); i++) diff |= (supplied.charCodeAt(i)||0) ^ (expected.charCodeAt(i)||0);
    return diff === 0;
  } catch { return false; }
}
const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; img-src https: http: data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'same-origin' };
function form(kind: string, key: string, enabled: number, extra = '') {
  return `<form method="post" action="/toggle"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="key" value="${esc(key)}">${extra}<input type="hidden" name="enabled" value="${enabled ? '0':'1'}"><button class="switch ${enabled?'on':''}" aria-label="${enabled?'Desativar':'Ativar'} ${esc(key)}" title="${enabled?'Desativar':'Ativar'}"><span></span></button></form>`;
}
function page(stores: Store[], sources: Source[], urls: SourceUrl[], section:'config'|'stores'|'sources', expandedSource:string, dashboard='') {
 const activeStores = stores.filter(s=>s.enabled).length; const activeUrls = urls.filter(u=>u.enabled).length;
 return adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Configurações | DescontoBom Manager</title><style>
*{box-sizing:border-box}body{margin:0;background:#f6f5f9;color:#201832;font:15px system-ui,sans-serif}header{background:#241139;color:white;padding:18px max(24px,calc((100% - 1180px)/2));display:flex;align-items:center;justify-content:space-between;gap:15px}header strong{font-size:19px}header span{font-size:12px;color:#d1b9ed}main{max-width:1180px;margin:auto;padding:32px 24px 70px}h1{font-size:28px;margin:0 0 5px}p{color:#756d80;margin:0;line-height:1.5}.intro{margin-bottom:25px}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:28px}.stat,.panel{background:white;border:1px solid #e9e5ef;border-radius:14px}.stat{padding:18px}.stat small{color:#716a7c}.stat strong{display:block;font-size:26px;margin-top:4px}.layout{display:grid;grid-template-columns:1fr 1.2fr;gap:20px;align-items:start}.panel{padding:22px}.panel h2{margin:0;font-size:19px}.sub{font-size:13px;margin:5px 0 18px}.row{display:flex;align-items:center;justify-content:space-between;gap:15px;padding:13px 0;border-top:1px solid #f0edf3}.row strong{display:block;font-size:14px}.muted{color:#817a8b;font-size:12px;overflow-wrap:anywhere}.source{border:1px solid #ece8f0;border-radius:10px;margin:10px 0}.source-head{padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px}.source summary{font-weight:700;cursor:pointer;color:#6828bc}.url-summary{padding:0 14px 12px;font-size:13px}.source .url-list{padding:0 14px}.url-list .row{font-size:13px}.switch{width:44px;height:25px;border:0;border-radius:99px;background:#cfcbd4;padding:3px;cursor:pointer;display:flex;align-items:center}.switch span{width:19px;height:19px;background:white;border-radius:50%;box-shadow:0 1px 3px #0003}.switch.on{background:#7732e3;justify-content:flex-end}.switch:focus-visible{outline:3px solid #ffb934;outline-offset:2px}.badge{font-size:11px;color:#7240aa;background:#f3eaff;padding:4px 8px;border-radius:20px}.notice{background:#f1ebfb;border-radius:10px;padding:14px;margin-bottom:24px;color:#50347a;font-size:13px}@media(max-width:700px){.stats{grid-template-columns:1fr 1fr}.layout{grid-template-columns:1fr}main{padding:24px 16px}header{padding:16px}.stat:last-child{grid-column:span 2}}
</style></head><body><header><strong>◉ DescontoBom <span>MANAGER</span></strong><nav><a href="/publicacoes" style="color:white;font-weight:600">Publicações →</a></nav></header><main>${section==='config' ? `<div class="page-heading"><div><div class="page-kicker">Painel de controle</div><h1>Visão geral</h1><p>Acompanhe as configurações das suas ofertas.</p></div><a class="primary-link" href="/publicacoes">Gerenciar publicações →</a></div><div class="notice">As Spiders conectadas recebem estas configurações ao sincronizar com o Manager.</div>${dashboard}<section class="stats" aria-label="Resumo"><div class="stat"><small>Lojas ativas</small><strong>${activeStores} / ${stores.length}</strong></div><div class="stat"><small>Fontes ativas</small><strong>${sources.filter(s=>s.enabled).length} / ${sources.length}</strong></div><div class="stat"><small>Endereços ativos</small><strong>${activeUrls} / ${urls.length}</strong></div></section><div class="layout"><section class="panel"><h2>Lojas</h2><p class="sub">Gerencie as lojas e seus limites.</p><a class="primary-link" href="/lojas">Gerenciar lojas →</a></section><section class="panel"><h2>Fontes de ofertas</h2><p class="sub">Gerencie os crawlers e seus endereços.</p><a class="primary-link" href="/fontes">Gerenciar fontes →</a></section></div>` : section==='stores' ? `<div class="page-heading"><div><div class="page-kicker">Gerenciamento</div><h1>Lojas</h1><p>Escolha as lojas e ajuste seus limites de leitura.</p></div></div><div class="notice">As Spiders conectadas recebem estas configurações ao sincronizar com o Manager.</div><section class="panel"><h2>Lojas</h2><p class="sub">Escolha as lojas das quais aceitar ofertas. ${activeStores} de ${stores.length} ativas.</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px"><form method="post" action="/lojas/toggle-all"><input type="hidden" name="enabled" value="1"><button>Habilitar todas</button></form><form method="post" action="/lojas/toggle-all"><input type="hidden" name="enabled" value="0"><button>Desabilitar todas</button></form></div>${stores.map(s=>`<div class="row"><div><strong>${esc(s.name)}</strong><span class="muted">${esc(s.domain)}</span></div><div style="display:flex;gap:12px;align-items:center"><a class="button" href="/loja?domain=${encodeURIComponent(s.domain)}" aria-label="Ajustes de ${esc(s.name)}">Ajustes</a>${form('store',s.domain,s.enabled)}</div></div>`).join('')}</section>` : `<div class="page-heading"><div><div class="page-kicker">Gerenciamento</div><h1>Fontes de ofertas</h1><p>Gerencie os crawlers e seus endereços.</p></div></div><div class="notice">As Spiders conectadas recebem estas configurações ao sincronizar com o Manager.</div><section class="panel"><h2>Fontes de ofertas</h2><p class="sub">Ative as fontes e seus endereços individualmente.</p>${sources.map(s=>{const items=urls.filter(u=>u.source===s.name);return `<div class="source"><div class="source-head"><strong>${esc(s.name)} <span class="badge">${items.filter(u=>u.enabled).length}/${items.length}</span></strong>${form('source',s.name,s.enabled)}</div><details ${expandedSource===s.name?'open':''}><summary class="url-summary">Ver endereços</summary><div class="url-list"><div style="display:flex;gap:8px;padding-bottom:10px"><form method="post" action="/enderecos"><input type="hidden" name="source" value="${esc(s.name)}"><input type="hidden" name="action" value="all"><button>Ativar todos</button></form><form method="post" action="/enderecos"><input type="hidden" name="source" value="${esc(s.name)}"><input type="hidden" name="action" value="none"><button>Desativar todos</button></form></div>${items.map(u=>`<div class="row"><span class="muted">${esc(u.url)}</span><div style="display:flex;gap:8px;align-items:center">${form('url',u.url,u.enabled,`<input type="hidden" name="source" value="${esc(s.name)}">`)}${u.custom?`<form method="post" action="/enderecos"><input type="hidden" name="source" value="${esc(s.name)}"><input type="hidden" name="url" value="${esc(u.url)}"><input type="hidden" name="action" value="delete"><button class="danger" aria-label="Remover ${esc(u.url)}">Remover</button></form>`:''}</div></div>`).join('')}<form method="post" action="/enderecos" style="display:flex;gap:8px;padding:12px 0"><input type="hidden" name="source" value="${esc(s.name)}"><input type="hidden" name="action" value="add"><input type="url" name="url" placeholder="Novo endereço" required><button>Adicionar</button></form></div></details></div>`}).join('')}</section>`}</main></body></html>`,section);
}
export default { async fetch(request: Request, env: Env): Promise<Response> {
 if (new URL(request.url).pathname === '/api/spider/logs') { try { return await ingest(request,env); } catch(e) { console.error('Log ingestion failed',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (new URL(request.url).pathname === '/api/spider/control') { try { return await spiderControl(request,env); } catch(e) { console.error('Spider control failed',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (new URL(request.url).pathname === '/api/spider/config') { try { return await spiderApi(request,env); } catch(e) { console.error('Spider API failed',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (!auth(request, env)) return new Response('Autenticação necessária', { status:401, headers:{'WWW-Authenticate':'Basic realm="DescontoBom Manager", charset="UTF-8"','Cache-Control':'no-store'} });
 const url=new URL(request.url);
 try {
  if (url.pathname === '/spiders' || url.pathname === '/spiders/toggle' || url.pathname === '/spiders/key' || url.pathname === '/spiders/delete' || url.pathname === '/spiders/control') return await spiders(request,env,headers);
  if (url.pathname === '/logs' || url.pathname === '/spiders/logs') return await logsPage(request,env,headers);
  if (url.pathname === '/configuracoes' || url.pathname === '/spiders/configuracoes') return await settings(request,env,headers);
  if (url.pathname === '/loja') return await storeSettings(request,env,headers);
  if (url.pathname === '/enderecos') return await manageSource(request,env);
  if (url.pathname === '/ui.js' && request.method === 'GET') return new Response(uiScript, {headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/logs-stream.js' && request.method === 'GET') return new Response(logStreamScript, {headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/editor.js' && request.method === 'GET') return new Response(editorScript, {headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/imagem/upload') return await uploadImage(request,env);
  if (url.pathname === '/publicacoes' || url.pathname.startsWith('/publicacoes/')) return await publications(request,env,headers);
  if (url.pathname === '/lojas/toggle-all' && request.method === 'POST') {
   if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida',{status:403});
   const enabled=(await request.formData()).get('enabled');
   if(enabled!=='0' && enabled!=='1') return new Response('Dados inválidos',{status:400});
   await env.DB.prepare('UPDATE stores SET enabled=?').bind(Number(enabled)).run();
   return new Response(null,{status:303,headers:{Location:'/lojas','Cache-Control':'no-store'}});
  }
  if (url.pathname === '/toggle' && request.method === 'POST') {
   if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida',{status:403});
   const body=await request.formData(); const kind=body.get('kind'), key=body.get('key'), enabled=body.get('enabled'), source=body.get('source');
   if(typeof key!=='string' || (enabled!=='0' && enabled!=='1')) return new Response('Dados inválidos',{status:400});
   let result;
   if(kind==='store') result=await env.DB.prepare('UPDATE stores SET enabled=? WHERE domain=?').bind(Number(enabled),key).run();
   else if(kind==='source') result=await env.DB.prepare('UPDATE sources SET enabled=? WHERE name=?').bind(Number(enabled),key).run();
   else if(kind==='url' && typeof source==='string') result=await env.DB.prepare('UPDATE source_urls SET enabled=? WHERE source=? AND url=?').bind(Number(enabled),source,key).run();
   else return new Response('Dados inválidos',{status:400});
   if (!result.meta.changes) return new Response('Item não encontrado',{status:404});
   return new Response(null,{status:303,headers:{Location:kind==='store'?'/lojas':kind==='url'?'/fontes?source='+encodeURIComponent(String(source)):'/fontes', 'Cache-Control':'no-store'}});
  }
  if (!['/','/lojas','/fontes'].includes(url.pathname) || request.method !== 'GET') return new Response('Não encontrado',{status:404});
  const [stores,sources,urls]=await Promise.all([env.DB.prepare('SELECT domain,name,enabled FROM stores ORDER BY name').all<Store>(),env.DB.prepare('SELECT name,enabled FROM sources ORDER BY name').all<Source>(),env.DB.prepare('SELECT u.source,u.url,u.enabled,EXISTS(SELECT 1 FROM custom_source_urls c WHERE c.source=u.source AND c.url=u.url) AS custom FROM source_urls u ORDER BY u.source,u.url').all<SourceUrl>()]);
  // O painel de publicações usa o D1 do catálogo; se falhar, o resto da página continua funcionando.
  const dashboard = url.pathname==='/' ? await publicationsDashboard(env).catch(e=>{ console.error('Dashboard failed',e); return '<section class="panel"><h2>Ofertas publicadas por loja</h2><p class="sub">Não foi possível carregar os dados agora. Atualize a página em instantes.</p></section>'; }) : '';
  return new Response(page(stores.results,sources.results,urls.results,url.pathname==='/lojas'?'stores':url.pathname==='/fontes'?'sources':'config',url.searchParams.get('source')||'',dashboard),{headers});
 } catch(e) { console.error(e); return new Response('Erro interno',{status:500,headers:{'Cache-Control':'no-store'}}); }
}, async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) { ctx.waitUntil(cleanLogs(env)); } } satisfies ExportedHandler<Env>;
