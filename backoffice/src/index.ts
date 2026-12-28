import { ingestCoupons, couponsPage } from './coupons';
import { internalSearchAnalytics } from './internal-search-analytics';
import { userAnalytics } from './user-analytics';
import { partnerAnalytics } from './partner-analytics';
import { searchConsole } from './search-console';
import { analytics, analyticsScript } from './analytics';
import { telegramWebhook, telegramQueue, telegramSourcePage, reconcileExtensionHandoffs } from './telegram-source';
import { extensionCapture, extensionSubmissions, spiderExtensionStatus, extensionSourcePage, cleanExtensionCaptures } from './extension-source';
import { prepareExtensionOffers } from './offer-pipeline';
import { manualQueuePage } from './manual-queue';
import { logStreamScript } from './log-stream';
import { ingest, logsPage, cleanLogs } from './logs';
import { spiders, spiderApi, spiderControl } from './spiders';
import { settings } from './settings';
import { storeSettings, manageSource } from './store-settings';
import { sourcesPage } from './sources';
import { adminify } from './admin';
import { editorScript } from './editor';
import { uiScript } from './ui';
import { uploadImage } from './upload';
import { publications } from './publications';
import { categories } from './categories';
import { tags } from './tags';
import { storeCategoriesPage, storesTabs, TABS_CSS } from './storefront';
import { publicationsDashboard, todayChannelSchedules } from './dashboard';
import { channels, channelsScript } from './channels';
import { dispatch, cleanSendData } from './dispatch';
import { spiderSchedulePage, dispatchSpiderSchedules } from './spider-schedule';
import { specials } from './specials';
import { mcpEndpoint, mcpKeyPage } from './mcp';
import { specialsEditorScript } from './specials-editor';
interface Env { ANALYTICS_DB: D1Database; LOGS_DB: D1Database; CATALOG_DB: D1Database; DB: D1Database; CATEGORY_MEDIA?: R2Bucket; FIREBASE_SERVICE_ACCOUNT?: string; SETTINGS_ENCRYPTION_KEY?: string; BASIC_USER: string; BASIC_PASSWORD: string }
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
function page(stores: Store[], sources: Source[], urls: SourceUrl[], section:'config'|'stores'|'sources', expandedSource:string, dashboard='', todayChannels='') {
 const activeStores = stores.filter(s=>s.enabled).length; const activeUrls = urls.filter(u=>u.enabled).length;
 return adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Configurações | DescontoBom Manager</title><style>
*{box-sizing:border-box}body{margin:0;background:#f6f5f9;color:#201832;font:15px system-ui,sans-serif}header{background:#241139;color:white;padding:18px max(24px,calc((100% - 1180px)/2));display:flex;align-items:center;justify-content:space-between;gap:15px}header strong{font-size:19px}header span{font-size:12px;color:#d1b9ed}main{max-width:1180px;margin:auto;padding:32px 24px 70px}h1{font-size:28px;margin:0 0 5px}p{color:#756d80;margin:0;line-height:1.5}.intro{margin-bottom:25px}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:28px}.stat,.panel{background:white;border:1px solid #e9e5ef;border-radius:14px}.stat{padding:18px}.stat small{color:#716a7c}.stat strong{display:block;font-size:26px;margin-top:4px}.layout{display:grid;grid-template-columns:1fr 1.2fr;gap:20px;align-items:start}.panel{padding:22px}.panel h2{margin:0;font-size:19px}.sub{font-size:13px;margin:5px 0 18px}.row{display:flex;align-items:center;justify-content:space-between;gap:15px;padding:13px 0;border-top:1px solid #f0edf3}.row strong{display:block;font-size:14px}.muted{color:#817a8b;font-size:12px;overflow-wrap:anywhere}.source{border:1px solid #ece8f0;border-radius:10px;margin:10px 0}.source-head{padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px}.source summary{font-weight:700;cursor:pointer;color:#6828bc}.url-summary{padding:0 14px 12px;font-size:13px}.source .url-list{padding:0 14px}.url-list .row{font-size:13px}.switch{width:44px;height:25px;border:0;border-radius:99px;background:#cfcbd4;padding:3px;cursor:pointer;display:flex;align-items:center}.switch span{width:19px;height:19px;background:white;border-radius:50%;box-shadow:0 1px 3px #0003}.switch.on{background:#7732e3;justify-content:flex-end}.switch:focus-visible{outline:3px solid #ffb934;outline-offset:2px}.badge{font-size:11px;color:#7240aa;background:#f3eaff;padding:4px 8px;border-radius:20px}.notice{background:#f1ebfb;border-radius:10px;padding:14px;margin-bottom:24px;color:#50347a;font-size:13px}@media(max-width:700px){.stats{grid-template-columns:1fr 1fr}.layout{grid-template-columns:1fr}main{padding:24px 16px}header{padding:16px}.stat:last-child{grid-column:span 2}}
${TABS_CSS}</style></head><body><header><strong>◉ DescontoBom <span>MANAGER</span></strong><nav><a href="/publicacoes" style="color:white;font-weight:600">Publicações →</a></nav></header><main>${section==='config' ? `<div class="page-heading"><div><div class="page-kicker">Painel de controle</div><h1>Visão geral</h1><p>Acompanhe as configurações das suas ofertas.</p></div><a class="primary-link" href="/publicacoes">Gerenciar publicações →</a></div><div class="notice">As Spiders conectadas recebem estas configurações ao sincronizar com o Manager.</div>${dashboard}${todayChannels}<section class="stats" aria-label="Resumo"><div class="stat"><small>Lojas ativas</small><strong>${activeStores} / ${stores.length}</strong></div><div class="stat"><small>Fontes ativas</small><strong>${sources.filter(s=>s.enabled).length} / ${sources.length}</strong></div><div class="stat"><small>Endereços ativos</small><strong>${activeUrls} / ${urls.length}</strong></div></section><div class="layout"><section class="panel"><h2>Lojas</h2><p class="sub">Gerencie as lojas e seus limites.</p><a class="primary-link" href="/lojas">Gerenciar lojas →</a></section><section class="panel"><h2>Fontes de ofertas</h2><p class="sub">Gerencie os crawlers e seus endereços.</p><a class="primary-link" href="/fontes">Gerenciar fontes →</a></section></div>` : section==='stores' ? `<div class="page-heading"><div><div class="page-kicker">Gerenciamento</div><h1>Lojas</h1><p>Escolha as lojas e ajuste seus limites de leitura.</p></div></div>${storesTabs('lojas')}<div class="notice">As Spiders conectadas recebem estas configurações ao sincronizar com o Manager.</div><section class="panel"><h2>Lojas</h2><p class="sub">Escolha as lojas das quais aceitar ofertas. ${activeStores} de ${stores.length} ativas.</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px"><form method="post" action="/lojas/toggle-all"><input type="hidden" name="enabled" value="1"><button>Habilitar todas</button></form><form method="post" action="/lojas/toggle-all"><input type="hidden" name="enabled" value="0"><button>Desabilitar todas</button></form></div>${stores.map(s=>`<div class="row"><div><strong>${esc(s.name)}</strong><span class="muted">${esc(s.domain)}</span></div><div style="display:flex;gap:12px;align-items:center"><a class="button" href="/loja?domain=${encodeURIComponent(s.domain)}" aria-label="Ajustes de ${esc(s.name)}">Ajustes</a>${form('store',s.domain,s.enabled)}</div></div>`).join('')}</section>` : ''}</main></body></html>`,section);
}
const worker = { async fetch(request: Request, env: Env): Promise<Response> {
 if (new URL(request.url).pathname === '/mcp') { try { return await mcpEndpoint(request,env); } catch(e) { console.error('MCP indisponível',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (new URL(request.url).pathname === '/api/spider/cupons') { try { return await ingestCoupons(request,env); } catch(e) { console.error('Coupon ingestion failed',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (new URL(request.url).pathname === '/api/spider/logs') { try { return await ingest(request,env); } catch(e) { console.error('Log ingestion failed',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (new URL(request.url).pathname === '/api/spider/control') { try { return await spiderControl(request,env); } catch(e) { console.error('Spider control failed',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (new URL(request.url).pathname === '/api/spider/config') { try { return await spiderApi(request,env); } catch(e) { console.error('Spider API failed',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (new URL(request.url).pathname === '/api/extension/capture') { try { return await extensionCapture(request,env); } catch(e) { console.error('Extension capture failed',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (new URL(request.url).pathname === '/api/extension/submissions') { try { return await extensionSubmissions(request,env); } catch(e) { console.error('Extension submissions failed',e); return Response.json({error:'Serviço indisponível'},{status:503,headers:{'Cache-Control':'no-store'}}); } }
 if (new URL(request.url).pathname === '/api/telegram/source') return telegramWebhook(request,env);
 if (new URL(request.url).pathname === '/api/spider/extension-status') return spiderExtensionStatus(request,env);
 if (new URL(request.url).pathname === '/api/spider/telegram-queue') return telegramQueue(request,env);
 if (!auth(request, env)) return new Response('Autenticação necessária', { status:401, headers:{'WWW-Authenticate':'Basic realm="DescontoBom Manager", charset="UTF-8"','Cache-Control':'no-store'} });
 const url=new URL(request.url);
 try {
  if (url.pathname === '/integracoes/mcp') return await mcpKeyPage(request,env,headers);
  if (url.pathname === '/analytics.js' && request.method === 'GET') return new Response(analyticsScript,{headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/analytics/buscas') return await internalSearchAnalytics(request,env,headers);
  if (url.pathname === '/analytics/usuarios') return await userAnalytics(request,env,headers);
  if (url.pathname === '/analytics/parceiros') return await partnerAnalytics(request,env,headers);
  if (url.pathname === '/analytics/busca') return await searchConsole(request,env,headers);
  if (url.pathname === '/analytics' || url.pathname === '/analytics/config') return await analytics(request,env,headers);
  if (url.pathname === '/envios' && url.searchParams.get('tipo') === 'cupons' && request.method === 'POST') return await couponsPage(request,env,headers);
  if (url.pathname === '/envios') return await manualQueuePage(request,env,headers);
  if (url.pathname === '/publicacoes/cupons' || url.pathname === '/cupons' || /^\/publicacoes\/cupons\/\d+$/.test(url.pathname)) return await couponsPage(request,env,headers);
  if (url.pathname === '/fontes/telegram') return telegramSourcePage(request,env,headers);
  if (url.pathname === '/fontes/extensao-chrome' || url.pathname.startsWith('/fontes/extensao-chrome/')) return await extensionSourcePage(request,env,headers);
  if (url.pathname === '/spiders/agenda') return await spiderSchedulePage(request,env,headers);
  if (url.pathname === '/spiders/detalhes' || url.pathname === '/spiders/nome' || url.pathname === '/spiders' || url.pathname === '/spiders/toggle' || url.pathname === '/spiders/key' || url.pathname === '/spiders/delete' || url.pathname === '/spiders/control') return await spiders(request,env,headers);
  if (url.pathname === '/logs' || url.pathname === '/spiders/logs') return await logsPage(request,env,headers);
  if (url.pathname === '/configuracoes' || url.pathname === '/spiders/configuracoes' || url.pathname === '/publicacoes/configuracoes') return await settings(request,env,headers);
  if (url.pathname === '/loja') return await storeSettings(request,env,headers);
  if (url.pathname === '/enderecos') return await manageSource(request,env);
  if (url.pathname === '/fontes' || (url.pathname === '/fonte' && request.method === 'GET')) return await sourcesPage(request,env,headers);
  if (url.pathname === '/spiders-status.js' && request.method === 'GET') return new Response(`setInterval(async()=>{if(document.hidden)return;try{const r=await fetch('/spiders',{cache:'no-store'});if(!r.ok)return;const page=new DOMParser().parseFromString(await r.text(),'text/html');['spider-status','spider-control','spider-pending'].forEach(attr=>{document.querySelectorAll('[data-'+attr+']').forEach(current=>{const fresh=Array.from(page.querySelectorAll('[data-'+attr+']')).find(item=>item.getAttribute('data-'+attr)===current.getAttribute('data-'+attr));if(fresh){current.className=fresh.className;current.textContent=fresh.textContent;if(attr==='spider-control')current.value=fresh.value}})})}catch{}},15000);`,{headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/ui.js' && request.method === 'GET') return new Response(uiScript, {headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/logs-stream.js' && request.method === 'GET') return new Response(logStreamScript, {headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/editor.js' && request.method === 'GET') return new Response(editorScript, {headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/canais.js' && request.method === 'GET') return new Response(channelsScript, {headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/canais' || url.pathname.startsWith('/canais/')) return await channels(request,env,headers);
  if (url.pathname === '/imagem/upload') return await uploadImage(request,env);
  if (url.pathname === '/categorias' || url.pathname.startsWith('/categorias/')) return await categories(request,env,headers);
  if (url.pathname === '/lojas/categorias' || url.pathname.startsWith('/lojas/categorias/')) return await storeCategoriesPage(request,env,headers);
  if (url.pathname === '/tags' || url.pathname.startsWith('/tags/')) return await tags(request,env,headers);
  if (url.pathname === '/especiais.js' && request.method === 'GET') return new Response(specialsEditorScript,{headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if (url.pathname === '/especiais' || url.pathname.startsWith('/especiais/')) return await specials(request,env,headers);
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
   return new Response(null,{status:303,headers:{Location:kind==='store'?'/lojas':kind==='url'?'/fonte?source='+encodeURIComponent(String(source)):key==='cuponomia'?'/fontes?tipo=cupons':'/fontes', 'Cache-Control':'no-store'}});
  }
  if (!['/','/lojas'].includes(url.pathname) || request.method !== 'GET') return new Response('Não encontrado',{status:404});
  const [stores,sources,urls]=await Promise.all([env.DB.prepare('SELECT domain,name,enabled FROM stores ORDER BY name').all<Store>(),env.DB.prepare('SELECT name,enabled FROM sources ORDER BY name').all<Source>(),env.DB.prepare('SELECT u.source,u.url,u.enabled,EXISTS(SELECT 1 FROM custom_source_urls c WHERE c.source=u.source AND c.url=u.url) AS custom FROM source_urls u ORDER BY u.source,u.url').all<SourceUrl>()]);
  // O painel de publicações usa o D1 do catálogo; se falhar, o resto da página continua funcionando.
  const dashboard = url.pathname==='/' ? await publicationsDashboard(env).catch(e=>{ console.error('Dashboard failed',e); return '<section class="panel"><h2>Ofertas publicadas por loja</h2><p class="sub">Não foi possível carregar os dados agora. Atualize a página em instantes.</p></section>'; }) : '';
  const todayChannels = url.pathname==='/' ? await todayChannelSchedules(env).catch(e=>{ console.error('Channel schedule dashboard failed',e); return '<section class="panel"><h2>Envios de hoje</h2><p>Não foi possível carregar os agendamentos.</p></section>'; }) : '';
  return new Response(page(stores.results,sources.results,urls.results,url.pathname==='/lojas'?'stores':'config',url.searchParams.get('source')||'',dashboard,todayChannels),{headers});
 } catch(e) { console.error(e); return new Response('Erro interno',{status:500,headers:{'Cache-Control':'no-store'}}); }
}, async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) { if (event.cron === '* * * * *') ctx.waitUntil(Promise.allSettled([dispatch(env),dispatchSpiderSchedules(env,new Date()),prepareExtensionOffers(env),reconcileExtensionHandoffs(env)]).then(results=>{for(const result of results)if(result.status==='rejected')console.error('Dispatch failed',result.reason)})); else ctx.waitUntil(Promise.all([cleanLogs(env),cleanSendData(env),cleanExtensionCaptures(env),env.DB.prepare("DELETE FROM spider_schedule_runs WHERE datetime(created_at) < datetime('now','-30 days') AND NOT EXISTS (SELECT 1 FROM spider_control c WHERE c.command_id=spider_schedule_runs.command_id)").run()])); } } satisfies ExportedHandler<Env>;

const ROBOTS_TXT = 'User-agent: *\nDisallow: /\n\n# Área administrativa privada: nada aqui deve ser indexado, rastreado ou usado para treinar modelos.\n';
const LLMS_TXT = '# DescontoBom Manager\n\n> Área administrativa privada. Todo o conteúdo é restrito e não autorizado para indexação, rastreamento, resumo ou treinamento de modelos de IA.\n\nUser-agent: *\nDisallow: /\n';
const NO_INDEX = 'noindex, nofollow, noarchive, nosnippet, noimageindex, noai, noimageai';
// robots.txt e llms.txt são públicos (sem Basic auth) para que os robôs leiam a proibição; toda resposta leva X-Robots-Tag.
const guarded = async (request: Request, env: Env): Promise<Response> => {
 const path = new URL(request.url).pathname;
 let res: Response;
 if ((path === '/robots.txt' || path === '/llms.txt' || path === '/llms-full.txt') && (request.method === 'GET' || request.method === 'HEAD')) res = new Response(path === '/robots.txt' ? ROBOTS_TXT : LLMS_TXT, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' } });
 else res = await worker.fetch(request, env);
 const out = new Response(res.body, res); out.headers.set('X-Robots-Tag', NO_INDEX); return out;
};
export default { fetch: guarded, scheduled: worker.scheduled } satisfies ExportedHandler<Env>;
