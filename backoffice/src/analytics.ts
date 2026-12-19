import { cities, border } from './brazil-geo';
import { adminify } from './admin';
import { decrypt, encrypt } from './crypto';

interface Env { ANALYTICS_DB: D1Database; DB: D1Database; SETTINGS_ENCRYPTION_KEY?: string; FIREBASE_SERVICE_ACCOUNT?: string }
type Account = { client_email: string; private_key: string };
type Report = { rows?: { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] }[]; totals?: { metricValues: { value: string }[] }[] };
type Snapshot = { payload: string; fetched_at: number };
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const json64 = (value: unknown) => b64(new TextEncoder().encode(JSON.stringify(value)));
const property = '450593102';
const reports: Record<string, { dimensions?: string[]; metrics: string[]; limit?: number }> = {
 summary: { metrics:['activeUsers','newUsers','sessions','screenPageViews','engagementRate','averageSessionDuration'] },
 daily: { dimensions:['date'], metrics:['activeUsers','sessions'], limit:90 },
 channels: { dimensions:['sessionDefaultChannelGroup'], metrics:['sessions','activeUsers'], limit:8 },
 pages: { dimensions:['pagePath'], metrics:['screenPageViews','activeUsers'], limit:10 },
 devices: { dimensions:['deviceCategory'], metrics:['sessions'], limit:5 },
 events: { dimensions:['eventName'], metrics:['eventCount'], limit:10 },
 brazil: { dimensions:['city','region'], metrics:['activeUsers'], limit:100 },
 realtime: { metrics:['activeUsers','screenPageViews','eventCount'] },
 liveMinutes: { dimensions:['minutesAgo'], metrics:['activeUsers'], limit:30 },
 livePages: { dimensions:['unifiedScreenName'], metrics:['screenPageViews'], limit:10 },
 liveCities: { dimensions:['city','country'], metrics:['activeUsers'], limit:10 },
 liveDevices: { dimensions:['deviceCategory'], metrics:['activeUsers'], limit:10 },
 liveEvents: { dimensions:['eventName'], metrics:['eventCount'], limit:10 },
};
export async function config(env: Env): Promise<{account: Account | null; source: string}> {
 const saved = await env.ANALYTICS_DB.prepare("SELECT value FROM analytics_settings WHERE key='service_account'").first<{value:string}>();
 let raw = ''; let source = 'Analytics';
 if (saved?.value) { if (!env.SETTINGS_ENCRYPTION_KEY) throw Error('Chave de criptografia indisponível.'); raw = await decrypt(saved.value, env.SETTINGS_ENCRYPTION_KEY); }
 else { source = 'Firebase'; raw = env.FIREBASE_SERVICE_ACCOUNT || ''; if (!raw && env.SETTINGS_ENCRYPTION_KEY) { const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key='firebaseKey'").first<{value:string}>(); if (row?.value) raw = await decrypt(row.value, env.SETTINGS_ENCRYPTION_KEY); } }
 if (!raw) return {account:null,source};
 const account = JSON.parse(raw) as Account;
 if (!account.client_email || !account.private_key) throw Error('Credencial de serviço inválida.');
 return {account,source};
}
export async function token(account: Account, scope='https://www.googleapis.com/auth/analytics.readonly'): Promise<string> {
 const pem = account.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
 const key = await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(pem),c=>c.charCodeAt(0)),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
 const now=Math.floor(Date.now()/1000), aud='https://oauth2.googleapis.com/token';
 const unsigned=json64({alg:'RS256',typ:'JWT'})+'.'+json64({iss:account.client_email,scope,aud,iat:now,exp:now+3600});
 const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,new TextEncoder().encode(unsigned));
 const response=await fetch(aud,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+b64(new Uint8Array(sig))})});
 if(!response.ok) throw Error('Não foi possível autenticar a conta de serviço no Google.');
 const result=await response.json() as {access_token?:string}; if(!result.access_token)throw Error('O Google não retornou um token de acesso.'); return result.access_token;
}
async function fetchReport(access: string, name: string, days: number): Promise<Report> {
 const def=reports[name]; const realtime=name==='realtime'||name.startsWith('live');
 const body: Record<string, unknown>={metrics:def.metrics.map(name=>({name})),limit:def.limit||1};
 if(def.dimensions)body.dimensions=def.dimensions.map(name=>({name}));
 if(name==='brazil')body.dimensionFilter={filter:{fieldName:'countryId',stringFilter:{matchType:'EXACT',value:'BR'}}};
 if(realtime&&def.dimensions)body.orderBys=[{metric:{metricName:def.metrics[0]},desc:true}];
 if(!realtime){body.dateRanges=[{startDate:`${days-1}daysAgo`,endDate:'today'}]; if(name==='daily')body.orderBys=[{dimension:{dimensionName:'date'}}];else if(def.dimensions)body.orderBys=[{metric:{metricName:def.metrics[0]},desc:true}];}
 const res=await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${property}:${realtime?'runRealtimeReport':'runReport'}`,{method:'POST',headers:{Authorization:`Bearer ${access}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!res.ok){if(res.status===403)throw Error('A conta de serviço precisa de acesso de leitura à propriedade e a Google Analytics Data API deve estar ativada no projeto.'); if(res.status===429)throw Error('Limite temporário de consultas do Google Analytics atingido.'); throw Error(`O Google Analytics respondeu com erro ${res.status}.`);}
 return await res.json() as Report;
}
async function data(env: Env, days: number, force=false, live=false) {
 const cfg=await config(env); const now=Date.now(); const names=Object.keys(reports).filter(name=>live?(name==='realtime'||name.startsWith('live')):(name!=='realtime'&&!name.startsWith('live')));
 const rows=(await env.ANALYTICS_DB.prepare('SELECT key,payload,fetched_at FROM analytics_snapshots WHERE key LIKE ?').bind(`v1:${property}:%`).all<{key:string;payload:string;fetched_at:number}>()).results;
 const saved=new Map(rows.map(r=>[r.key,r])); const result:Record<string,{report:Report|null;at:number;error?:string}>={};
 const key=(name:string)=>`v1:${property}:${live?'live-v2':days}:${name}`;
 const need=names.filter(name=>{const r=saved.get(key(name));return force||!r||now-r.fetched_at>(live?60000:600000)});
 let access=''; let authError='';
 if(need.length&&cfg.account){try{access=await token(cfg.account)}catch(e){authError=e instanceof Error?e.message:'Falha de autenticação.'}}
 if(!cfg.account) authError='Configure uma conta de serviço para consultar o Google Analytics.';
 await Promise.all(names.map(async name=>{
  const old=saved.get(key(name)); let current:Snapshot|undefined=old; let error='';
  if(need.includes(name)){
   if(access){try{const report=await fetchReport(access,name,days);current={payload:JSON.stringify(report),fetched_at:Date.now()};await env.ANALYTICS_DB.prepare('INSERT INTO analytics_snapshots (key,payload,fetched_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,fetched_at=excluded.fetched_at').bind(key(name),current.payload,current.fetched_at).run()}catch(e){error=e instanceof Error?e.message:'Falha na consulta.'}}
   else error=authError;
  }
  let report:Report|null=null; try{if(current)report=JSON.parse(current.payload) as Report}catch{error='Dados armazenados inválidos.'}
  result[name]={report,at:current?.fetched_at||0,...(error?{error}:{})};
 }));
 return {result,cfg};
}
const fmt=(v:unknown)=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:0}).format(Number(v)||0);
const val=(r:Report|null,i:number)=>r?.rows?.[0]?.metricValues?.[i]?.value;
const when=(at:number)=>at?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}).format(new Date(at)):'ainda não disponível';
function rows(report:Report|null, suffix='') { const list=report?.rows||[]; return list.length?`<div class="a-list">${list.map(r=>`<div><span title="${esc(r.dimensionValues?.[0]?.value)}">${esc(r.dimensionValues?.[0]?.value||'(não informado)')}</span><strong>${fmt(r.metricValues?.[0]?.value)}${suffix}</strong></div>`).join('')}</div>`:'<p class="a-empty">Sem dados disponíveis para este período.</p>'; }
const normalizeGeo=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const regions:Record<string,string>={'acre':'AC','alagoas':'AL','amapa':'AP','amazonas':'AM','bahia':'BA','ceara':'CE','distrito federal':'DF','espirito santo':'ES','goias':'GO','maranhao':'MA','mato grosso':'MT','mato grosso do sul':'MS','minas gerais':'MG','para':'PA','paraiba':'PB','parana':'PR','pernambuco':'PE','piaui':'PI','rio de janeiro':'RJ','rio grande do norte':'RN','rio grande do sul':'RS','rondonia':'RO','roraima':'RR','santa catarina':'SC','sao paulo':'SP','sergipe':'SE','tocantins':'TO'};
const cityIndex=new Map<string,[string,string,number,number]>();
for(const c of cities)cityIndex.set(`${normalizeGeo(c[0])}|${c[1]}`,c);
function brazilMap(report:Report|null){
 if(!report)return '<p class="a-empty">Dados de localização ainda não disponíveis.</p>';
 const list=report.rows||[];if(!list.length)return '<p class="a-empty">Nenhuma cidade identificada no período.</p>';
 const projected=(lon:number,lat:number)=>({x:(lon+74)*10,y:(6-lat)*10});
 const path=border.map((c,i)=>{const p=projected(c[0],c[1]);return `${i?'L':'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`}).join(' ')+' Z';
 const items=list.map(row=>{const city=row.dimensionValues?.[0]?.value||'(não informado)',region=row.dimensionValues?.[1]?.value||'',n=normalizeGeo(region).replace(/^state of /,'').replace(/ state$/,'');const uf=regions[n]||region.toUpperCase();return {city,region,uf,count:Number(row.metricValues?.[0]?.value)||0,location:cityIndex.get(`${normalizeGeo(city)}|${uf}`)}});
 const max=Math.max(1,...items.map(i=>i.count));
 const points=items.filter(i=>i.location).sort((a,b)=>b.count-a.count);
 return `<div class="a-map-layout"><svg class="a-brazil-map" viewBox="0 0 430 420" role="img" aria-label="Mapa do Brasil com usuários por cidade"><path d="${path}" class="a-map-land"/>${points.map(i=>{const p=projected(i.location![3],i.location![2]);const radius=3+Math.sqrt(i.count/max)*12;return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${radius.toFixed(1)}" class="a-map-dot"><title>${esc(i.city)}, ${esc(i.uf)}: ${fmt(i.count)} usuários</title></circle>`}).join('')}</svg><div class="a-map-cities"><h3>Cidades com mais usuários</h3><div class="a-list">${items.map(i=>`<div><span>${esc(i.city)}${i.uf&&i.uf!=='(NOT SET)'?`, ${esc(i.uf)}`:''}${!i.location?' <small>· sem localização no mapa</small>':''}</span><strong>${fmt(i.count)}</strong></div>`).join('')}</div></div></div><p class="a-map-note">Até 100 cidades · localização aproximada pelo Google Analytics. Usuários de cidades diferentes podem se sobrepor; os totais não devem ser somados como pessoas únicas.</p>`;
}
function timeline(chart: NonNullable<Report['rows']>) {
 const width=1000, height=180, top=12, bottom=height-12;
 const values=chart.map(row=>Math.max(0,Number(row.metricValues?.[0]?.value)||0));
 const max=Math.max(1,...values);
 const point=(i:number)=>({x:chart.length===1?width/2:i*width/(chart.length-1),y:bottom-(values[i]/max)*(bottom-top)});
 const coords=chart.map((_,i)=>point(i));
 const line=coords.map((p,i)=>`${i?'L':'M'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');
 const area=`${line} L ${coords[coords.length-1].x.toFixed(2)} ${bottom} L ${coords[0].x.toFixed(2)} ${bottom} Z`;
 const date=(s:string)=>/^\d{8}$/.test(s)?`${s.slice(6,8)}/${s.slice(4,6)}/${s.slice(0,4)}`:s;
 const first=date(chart[0].dimensionValues?.[0]?.value||'');
 const last=date(chart[chart.length-1].dimensionValues?.[0]?.value||'');
 return `<div class="a-chart"><svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Usuários ativos por dia, de ${esc(first)} a ${esc(last)}"><line x1="0" y1="${bottom}" x2="${width}" y2="${bottom}" class="a-chart-baseline"/><line x1="0" y1="${(top+bottom)/2}" x2="${width}" y2="${(top+bottom)/2}" class="a-chart-gridline"/><path d="${area}" class="a-chart-area"/><path d="${line}" class="a-chart-line"/>${coords.map((p,i)=>`<circle cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="4" class="a-chart-point"><title>${esc(date(chart[i].dimensionValues?.[0]?.value||''))}: ${fmt(values[i])} usuários</title></circle>`).join('')}</svg><div class="a-chart-labels"><span>${esc(first)}</span><span>${esc(last)}</span></div><details class="a-chart-details"><summary>Ver valores por dia</summary><table><thead><tr><th>Data</th><th>Usuários ativos</th></tr></thead><tbody>${chart.map((row,i)=>`<tr><td>${esc(date(row.dimensionValues?.[0]?.value||''))}</td><td>${fmt(values[i])}</td></tr>`).join('')}</tbody></table></details></div>`;
}
function renderHistory(d:Awaited<ReturnType<typeof data>>,days:number){
 const {result:r,cfg}=d;const missing=Object.values(r).find(x=>x.error);const m=(i:number)=>r.summary.report?fmt(val(r.summary.report,i)):'—';
 const cards=[['Usuários ativos',m(0),'Pessoas que interagiram'],['Novos usuários',m(1),'Primeira visita no período'],['Sessões',m(2),'Visitas iniciadas'],['Visualizações',m(3),'Páginas vistas'],['Engajamento',r.summary.report?`${(Number(val(r.summary.report,4)||0)*100).toLocaleString('pt-BR',{maximumFractionDigits:1})}%`:'—','Sessões engajadas'],['Tempo médio',r.summary.report?`${fmt(val(r.summary.report,5))} s`:'—','Duração média por sessão']];
 const chart=r.daily.report?.rows||[];
 return `<div id="analytics-data">${missing?`<div class="a-warning"><strong>Não foi possível atualizar todos os dados.</strong> ${esc(missing.error)} ${Object.values(r).some(x=>x.report)?'Os últimos dados disponíveis continuam sendo exibidos.':''}</div>`:''}<div class="a-section"><div><h2>Visão geral</h2><p>Últimos ${days} dias · atualização: ${esc(when(r.summary.at))}</p></div><nav aria-label="Período">${[7,28,90].map(n=>`<a class="${n===days?'selected':''}" href="/analytics?visao=historico&amp;periodo=${n}" ${n===days?'aria-current="page"':''}>${n} dias</a>`).join('')}</nav></div><div class="a-cards">${cards.map(c=>`<div class="a-card"><span>${c[0]}</span><strong>${c[1]}</strong><small>${c[2]}</small></div>`).join('')}</div><div class="a-grid"><section class="a-panel a-wide"><h2>Usuários ao longo do tempo</h2><p>Usuários ativos por dia</p>${chart.length?timeline(chart):'<p class="a-empty">Sem dados disponíveis para este período.</p>'}</section><section class="a-panel a-wide"><h2>Usuários no Brasil</h2><p>Usuários ativos por cidade · últimos ${days} dias</p>${brazilMap(r.brazil.report)}</section><section class="a-panel"><h2>Origem do tráfego</h2><p>Sessões por canal</p>${rows(r.channels.report)}</section><section class="a-panel"><h2>Páginas mais acessadas</h2><p>Visualizações por caminho</p>${rows(r.pages.report)}</section><section class="a-panel"><h2>Dispositivos</h2><p>Sessões por tipo</p>${rows(r.devices.report)}</section><section class="a-panel"><h2>Eventos</h2><p>Eventos mais frequentes</p>${rows(r.events.report)}</section></div><p class="a-foot">Os dados históricos dependem do processamento do Google e podem sofrer atrasos ou revisões. Conta: ${esc(cfg.account?.client_email||'não configurada')} (${esc(cfg.source)}).</p></div>`;
}
function liveRows(report:Report|null, kind:'users'|'views'|'events') {
 if(!report)return '<p class="a-empty">Dados temporariamente indisponíveis.</p>';
 const list=report.rows||[];if(!list.length)return '<p class="a-empty">Nenhuma atividade registrada nos últimos 30 minutos.</p>';
 return `<div class="a-list">${list.map(r=>{const d=r.dimensionValues||[];const label=d.map(x=>x.value==='(not set)'?'Não informado':x.value).join(' · ');return `<div><span title="${esc(label)}">${esc(label)}</span><strong>${fmt(r.metricValues?.[0]?.value)} <small>${kind==='users'?'usuários':kind==='views'?'visualizações':'eventos'}</small></strong></div>`}).join('')}</div>`;
}
function realtimeChart(report:Report|null){
 if(!report)return '<p class="a-empty">Dados temporariamente indisponíveis.</p>';
 const m=new Map((report.rows||[]).map(r=>[Number(r.dimensionValues?.[0]?.value),Number(r.metricValues?.[0]?.value)||0]));
 const values=Array.from({length:30},(_,i)=>m.get(29-i)||0),max=Math.max(1,...values);
 return `<div class="rt-chart" role="img" aria-label="Usuários ativos em cada um dos últimos 30 minutos">${values.map((value,i)=>`<div class="rt-column"><span style="height:${Math.max(2,value/max*100)}%" title="${29-i===0?'Neste minuto':`Há ${29-i} min`}: ${fmt(value)} usuários"></span></div>`).join('')}</div><div class="a-chart-labels"><span>Há 30 min</span><span>Agora</span></div><p class="rt-note">O mesmo usuário pode aparecer em vários minutos; não some as barras.</p>`;
}
function renderLive(d:Awaited<ReturnType<typeof data>>){
 const {result:r,cfg}=d;const missing=Object.values(r).find(x=>x.error);const current=r.realtime.report;
 return `<div id="analytics-data">${missing?`<div class="a-warning"><strong>Não foi possível atualizar todos os dados.</strong> ${esc(missing.error)} ${Object.values(r).some(x=>x.report)?'Os últimos dados disponíveis continuam sendo exibidos.':''}</div>`:''}<div class="a-live"><div><span class="a-live-label"><i></i> AGORA · ÚLTIMOS 30 MINUTOS</span><strong>${current?fmt(val(current,0)):'—'}</strong><span>usuários ativos</span></div><div class="a-live-meta">Propriedade ${property}<br>Atualizado: ${esc(when(r.realtime.at))}<br><small>Atualização automática a cada minuto enquanto esta página estiver aberta.</small></div></div><div class="a-cards rt-cards"><div class="a-card"><span>Visualizações</span><strong>${current?fmt(val(current,1)):'—'}</strong><small>Nos últimos 30 minutos</small></div><div class="a-card"><span>Eventos</span><strong>${current?fmt(val(current,2)):'—'}</strong><small>Nos últimos 30 minutos</small></div><div class="a-card"><span>Janela de análise</span><strong>30 min</strong><small>Dados em tempo real do Google</small></div></div><div class="a-grid"><section class="a-panel a-wide"><h2>Atividade minuto a minuto</h2><p>Usuários ativos em cada minuto</p>${realtimeChart(r.liveMinutes.report)}</section><section class="a-panel"><h2>Páginas em destaque</h2><p>Visualizações por título da página</p>${liveRows(r.livePages.report,'views')}</section><section class="a-panel"><h2>Cidades</h2><p>Usuários ativos por cidade e país</p>${liveRows(r.liveCities.report,'users')}</section><section class="a-panel"><h2>Dispositivos</h2><p>Usuários ativos por tipo</p>${liveRows(r.liveDevices.report,'users')}</section><section class="a-panel"><h2>Eventos recentes</h2><p>Eventos dos últimos 30 minutos</p>${liveRows(r.liveEvents.report,'events')}</section></div><p class="a-foot">Os dados são agregados pelo Google Analytics e podem sofrer pequenos atrasos. Conta: ${esc(cfg.account?.client_email||'não configurada')} (${esc(cfg.source)}).</p></div>`;
}
const css=`.a-tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:22px}.a-views{display:flex;gap:8px;margin:0 0 20px}.a-views a{padding:9px 14px;text-decoration:none;color:#6f31d7;font-size:13px;font-weight:700;border-radius:9px;border:1px solid #e4d8f1;background:#fff}.a-views a.active{color:#fff;background:#7131d8;border-color:#7131d8}.rt-cards{margin-top:15px}.rt-chart{display:flex;align-items:end;gap:5px;height:140px;margin-top:20px;border-bottom:1px solid #e9e5ef}.rt-column{flex:1;height:100%;display:flex;align-items:end}.rt-column span{width:100%;background:#a77ae8;border-radius:4px 4px 0 0}.rt-note,.a-list small{color:#8b8196;font-size:11px}.rt-note{margin-top:8px!important}.a-tabs a{padding:8px 13px;border-radius:8px;background:white;color:#6f31d7;text-decoration:none;font-weight:700;font-size:12px;border:1px solid #e9e5ef}.a-tabs a.active{background:#eee5fc}.a-live{background:linear-gradient(115deg,#5421a4,#803ce0);color:white;border-radius:18px;padding:25px 30px;display:flex;justify-content:space-between;align-items:end;gap:20px}.a-live strong{display:block;font-size:52px;line-height:1.1;letter-spacing:-2px;margin:12px 0 3px}.a-live-label{font-size:11px;letter-spacing:1px;font-weight:800;color:#e6d3ff}.a-live-label i{display:inline-block;width:8px;height:8px;border-radius:50%;background:#63ecaf;margin-right:6px}.a-live-meta{font-size:12px;line-height:1.8;color:#eadfff;text-align:right}.a-live-meta small{color:#ddd0f5}.a-section{display:flex;justify-content:space-between;align-items:end;gap:15px;margin:30px 0 16px}.a-section h2,.a-panel h2{margin:0;font-size:17px}.a-section p,.a-panel p{margin:5px 0 0;font-size:12px}.a-section nav{display:flex;background:#fff;border:1px solid #e9e5ef;border-radius:10px;padding:4px}.a-section nav a{padding:7px 11px;border-radius:7px;text-decoration:none;font-size:12px;font-weight:700}.a-section nav a.selected{background:#eee5fc;color:#6125c0}.a-cards{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.a-card,.a-panel{background:#fff;border:1px solid #e9e5ef;border-radius:13px;padding:19px}.a-card span,.a-card small{display:block;color:#7f758c;font-size:12px}.a-card strong{display:block;font-size:27px;margin:8px 0 4px;letter-spacing:-.7px}.a-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:16px}.a-wide{grid-column:1/-1}.a-chart{margin-top:20px}.a-chart svg{width:100%;height:180px;display:block;overflow:visible}.a-chart-baseline,.a-chart-gridline{stroke:#e9e5ef;stroke-width:1;vector-effect:non-scaling-stroke}.a-chart-gridline{stroke-dasharray:4 5}.a-chart-area{fill:#a77ae8;fill-opacity:.12}.a-chart-line{fill:none;stroke:#7838da;stroke-width:3;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}.a-chart-point{fill:#7838da;stroke:white;stroke-width:2;vector-effect:non-scaling-stroke}.a-chart-labels{display:flex;justify-content:space-between;color:#82798e;font-size:11px;margin-top:6px}.a-chart-details{margin-top:14px;color:#6f31d7;font-size:12px}.a-chart-details summary{cursor:pointer;font-weight:650}.a-chart-details table{width:100%;border-collapse:collapse;margin-top:8px;color:#45394f}.a-chart-details th,.a-chart-details td{text-align:left;padding:7px;border-bottom:1px solid #f1eef4}.a-chart-details th:last-child,.a-chart-details td:last-child{text-align:right}.a-map-layout{display:grid;grid-template-columns:minmax(230px,1fr) minmax(220px,1fr);gap:25px;align-items:start;margin-top:15px}.a-brazil-map{width:100%;max-height:420px}.a-map-land{fill:#f0eafb;stroke:#c4b3e5;stroke-width:1.5}.a-map-dot{fill:#7936dc;fill-opacity:.62;stroke:#fff;stroke-width:1}.a-map-cities h3{font-size:13px;margin:5px 0}.a-map-cities .a-list{max-height:360px;overflow:auto}.a-map-cities small{color:#8a8194}.a-map-note{font-size:11px!important;margin-top:12px!important}.a-list{margin-top:12px}.a-list div{display:flex;justify-content:space-between;gap:20px;border-top:1px solid #f1eef4;padding:10px 0;font-size:12px}.a-list span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.a-list strong{white-space:nowrap}.a-empty{padding:20px 0}.a-warning{background:#fff5e3;color:#7a4b08;border:1px solid #f6d99d;border-radius:10px;padding:15px;margin-bottom:15px}.a-foot{font-size:12px;margin:22px 0}.a-config{margin-top:18px}.a-config summary{cursor:pointer;font-weight:700}.a-config label{display:block;font-weight:600;margin:14px 0 7px}.a-config textarea{min-height:120px}.a-config button{margin-top:12px}@media(max-width:700px){.a-map-layout{grid-template-columns:1fr}.a-brazil-map{max-height:330px}.a-cards{grid-template-columns:1fr 1fr}.a-grid{grid-template-columns:1fr}.a-wide{grid-column:auto}.a-live{align-items:start;flex-direction:column}.a-live-meta{text-align:left}.a-section{align-items:start;flex-direction:column}}`;
export async function analytics(request: Request,env: Env,headers:Record<string,string>):Promise<Response>{
 const url=new URL(request.url); if(url.pathname==='/analytics/config'&&request.method==='POST'){
  if(request.headers.get('Origin')!==url.origin)return new Response('Origem inválida',{status:403});
  if(!env.SETTINGS_ENCRYPTION_KEY)return new Response('Criptografia não configurada',{status:503});
  const form=await request.formData();const raw=String(form.get('credentials')||'').trim();
  if(!raw||raw.length>30000)return new Response('Credencial inválida',{status:400});
  try{const a=JSON.parse(raw) as Account;if(!a.client_email||!a.private_key||!a.client_email.endsWith('.gserviceaccount.com'))throw Error();await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(a.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'')),c=>c.charCodeAt(0)),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);}catch{return new Response('JSON de conta de serviço inválido',{status:400})}
  await env.ANALYTICS_DB.prepare("INSERT INTO analytics_settings(key,value) VALUES ('service_account',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(await encrypt(raw,env.SETTINGS_ENCRYPTION_KEY)).run();
  return new Response(null,{status:303,headers:{Location:'/analytics?atualizar=1','Cache-Control':'no-store'}});
 }
 if(request.method!=='GET'||url.pathname!=='/analytics')return new Response('Não encontrado',{status:404});
 const requested=Number(url.searchParams.get('periodo'));const days=[7,28,90].includes(requested)?requested:28;
 const live=url.searchParams.get('visao')!=='historico'&&!url.searchParams.has('periodo');
 const d=await data(env,days,url.searchParams.get('atualizar')==='1',live);
 const html=adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Analytics | DescontoBom Manager</title><style>${css}</style></head><body><header></header><main><div class="page-heading"><div><div class="page-kicker">Desempenho do site</div><h1>Analytics</h1><p>Seu público, tráfego e conteúdo em um só lugar.</p></div><a class="primary-link" href="/analytics?visao=${live?'tempo-real':'historico'}${live?'':`&amp;periodo=${days}`}&amp;atualizar=1">Atualizar agora ↻</a></div><nav class="a-tabs" aria-label="Relatórios"><a class="active" aria-current="page" href="/analytics">Google Analytics</a><a href="/analytics/busca">Search Console</a><a href="/analytics/parceiros">Parceiros</a><a href="/analytics/usuarios">Usuários</a><a href="/analytics/buscas">Busca interna</a></nav><nav class="a-views" aria-label="Visão do Google Analytics"><a href="/analytics?visao=tempo-real" class="${live?'active':''}" ${live?'aria-current="page"':''}>Tempo real</a><a href="/analytics?visao=historico" class="${!live?'active':''}" ${!live?'aria-current="page"':''}>Histórico</a></nav>${live?renderLive(d):renderHistory(d,days)}<details class="panel a-config"><summary>Configurar conta de serviço</summary><p>Conceda à conta acesso de leitura à propriedade ${property} no Google Analytics e ative a Google Analytics Data API no projeto da conta. Sem credencial própria, usamos a conta do Firebase configurada no Manager.</p><form method="post" action="/analytics/config"><label for="credentials">JSON da conta de serviço</label><textarea id="credentials" name="credentials" required autocomplete="off" placeholder="Cole aqui o JSON da conta de serviço"></textarea><p>A credencial é criptografada antes de ser salva na base separada do Analytics.</p><button type="submit">Salvar credencial</button></form></details></main>${live?'<script src="/analytics.js" defer></script>':''}</body></html>`,'analytics');
 return new Response(html,{headers});
}
export const analyticsScript=`setInterval(async()=>{if(document.hidden)return;try{const u=new URL(location.href);u.searchParams.delete('atualizar');const r=await fetch(u.pathname+u.search,{cache:'no-store'});if(!r.ok)return;const p=new DOMParser().parseFromString(await r.text(),'text/html');const old=document.getElementById('analytics-data'),next=p.getElementById('analytics-data');if(old&&next&&!old.contains(document.activeElement))old.replaceWith(next)}catch{}},60000);`;
