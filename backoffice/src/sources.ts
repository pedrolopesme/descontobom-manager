import { adminify } from './admin';

interface Env { DB: D1Database }
type Source = { name: string; type: 'descontos' | 'cupons'; enabled: number; total: number; active: number; custom: number; max_offers: number };
type Address = { url: string; enabled: number; custom: number; max_offers: number; name: string | null; store_domain: string | null };
type Store = { domain: string; name: string };

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const pct = (a: number, b: number) => (b ? Math.round(a / b * 100) : 0);
const fmt = (n: number) => n.toLocaleString('pt-BR');

/** Domínio em destaque e o resto do endereço apagado, para a lista ser lida de relance. */
function split(u: string) {
  try {
    const x = new URL(u);
    let rest = x.pathname + x.search;
    try { rest = decodeURI(rest); } catch { /* mantém codificado */ }
    return { host: x.host.replace(/^www\./, ''), rest: rest === '/' ? '' : rest };
  } catch { return { host: u, rest: '' }; }
}

const STYLE = `<style>
.muted{color:#817a8b;font-size:12px}
.back{display:inline-flex;gap:6px;align-items:center;margin-bottom:14px;font-size:13px;font-weight:600;color:#6f31d7;text-decoration:none}.back:hover{text-decoration:underline}
.chip{display:inline-flex;align-items:center;gap:5px;background:#f3edfc;color:#6234a5;border-radius:99px;padding:3px 9px;font-size:11px;font-weight:650;white-space:nowrap;letter-spacing:0}
.chip.ok{background:#e7f6ee;color:#1d7046}.chip.dim{background:#f3f2f5;color:#857d90}.chip.warn{background:#fff3df;color:#94560a}
.chip.ok:before,.chip.dim:before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.switch{width:44px;height:25px;border:0;border-radius:99px;background:#cfcbd4;padding:3px;cursor:pointer;display:flex;align-items:center;flex:none;transition:background .15s}.switch span{width:19px;height:19px;background:#fff;border-radius:50%;box-shadow:0 1px 3px #0003}.switch.on{background:#7732e3;justify-content:flex-end}
input[type=checkbox]{width:17px;height:17px;accent-color:#7732e3;flex:none;cursor:pointer;margin:0}
.bar{height:6px;border-radius:99px;background:#eee9f4;overflow:hidden}.bar i{display:block;height:100%;border-radius:inherit;background:linear-gradient(90deg,#8b4cf0,#6f31d7);transition:width .25s}
.src-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:22px}
.src-stat{background:#fff;border:1px solid #e9e5ef;border-radius:12px;padding:15px 17px;display:grid;gap:4px;align-content:start}
.src-stat small{color:#7d7488;font-size:12px}.src-stat strong{font-size:23px;letter-spacing:-.5px;line-height:1.15}.src-stat strong em{font-style:normal;font-size:14px;color:#8a8194;font-weight:600;letter-spacing:0}.src-stat .bar{margin-top:6px}
.src-flash{border-radius:10px;padding:12px 15px;margin-bottom:18px;font-size:13px;background:#e9f7ee;border:1px solid #c6e8d1;color:#1f6b3a}.src-flash.warn{background:#fff6e5;border-color:#f3dfb2;color:#8a5a00}
.notice.warn{background:#fff6e5;border-color:#f3dfb2;color:#8a5a00}

/* Listagem */
.src-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px}
.src-card{background:#fff;border:1px solid #e9e5ef;border-radius:14px;padding:18px;display:grid;gap:14px;transition:border-color .15s,box-shadow .15s}
.src-card:hover{border-color:#d8c8f3;box-shadow:0 6px 20px #2b174a0f}
.src-card[data-state=off]{background:#fcfbfd}.src-card[data-state=off] .src-name{color:#8a8194}
.src-card-top{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.src-name{font-size:16px;font-weight:700;color:#211a34;text-decoration:none;display:block;margin-bottom:5px;overflow-wrap:anywhere}.src-name:hover{color:#6f31d7}
.src-card-meta{display:flex;gap:6px;flex-wrap:wrap}
.src-progress{display:grid;gap:7px}.src-progress-label{display:flex;justify-content:space-between;font-size:12px;color:#6f6879}.src-progress-label strong{color:#211a34}
.src-card[data-state=off] .bar i{background:#c9c2d4}
.src-card-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;border-top:1px solid #f1eef4;padding-top:12px}
.src-card-foot a{font-weight:650;font-size:13px;color:#6f31d7;text-decoration:none}.src-card-foot a:hover{text-decoration:underline}
.src-card[data-state=on] .st-off,.src-card[data-state=off] .st-on,.src-page[data-state=on] .src-top .st-off,.src-page[data-state=off] .src-top .st-on,.addr-list .row[data-state=on] .st-off,.addr-list .row[data-state=off] .st-on{display:none}

/* Detalhe */
.src-top{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;margin-bottom:22px;flex-wrap:wrap}
.src-top h1{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.src-top h1 .chip{font-size:12px}.src-top p{margin:0}
.src-master{display:flex;align-items:center;gap:14px;background:#fff;border:1px solid #e9e5ef;border-radius:12px;padding:12px 16px}
.src-master strong{display:block;font-size:13px}.src-master small{display:block;color:#817a8b;font-size:12px}
.src-page[data-state=on] .when-off,.src-page[data-state=off] .when-on{display:none}
.src-layout{display:grid;grid-template-columns:minmax(0,1fr) 330px;gap:18px;align-items:start}.src-layout>*{min-width:0}
.src-side{display:grid;gap:18px}.src-side .panel{margin:0}
.src-side .sub,.src-addrs .sub{font-size:13px;color:#716a7c;margin:5px 0 14px}
.src-sechead{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap}
.src-allbtns{display:flex;gap:8px}.src-allbtns button{padding:8px 12px;font-size:12px}
.src-tools{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px}
.src-search{flex:1;min-width:200px;padding:10px 12px;border:1px solid #dcd6e3;border-radius:9px;font:inherit;background:#fff}
.seg{display:inline-flex;background:#f3f1f6;border-radius:9px;padding:3px;gap:2px}
.src-page .seg button{background:transparent!important;color:#5d5568!important;border:0;border-radius:7px;padding:7px 11px;font-size:12px;font-weight:650;cursor:pointer;box-shadow:none}
.src-page .seg button:hover{color:#211a34!important}
.src-page .seg button[aria-pressed=true]{background:#fff!important;color:#211a34!important;box-shadow:0 1px 3px #2b174a1f}
.src-page .addr-limit button,.src-page .src-bulkbar button:not(.danger),.src-page .src-allbtns button{background:#f4edfd!important;color:#6830bf!important}
.src-page .addr-limit button:hover,.src-page .src-bulkbar button:not(.danger):hover,.src-page .src-allbtns button:hover{background:#e9dafb!important;color:#5e26bb!important}
.src-bulkbar{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:#faf8fd;border:1px solid #eee8f6;border-radius:10px;padding:8px 12px;margin-bottom:6px}
.src-bulkbar label{display:flex;gap:8px;align-items:center;font-size:13px;font-weight:600;cursor:pointer}
.src-bulkbar .spacer{flex:1}.src-bulkbar button{padding:7px 12px;font-size:12px}
.addr-list .row{display:grid;grid-template-columns:20px minmax(0,1fr) auto;align-items:center;gap:12px;padding:12px 8px;border-top:1px solid #f1eef4;border-radius:0}
.addr-list .row:first-child{border-top:0}
.addr-list .row[data-state=off] .addr-url{opacity:.55}
.addr-main{min-width:0;display:grid;gap:5px}
.addr-url{display:block;text-decoration:none;color:#7d7488;font-size:13px;overflow-wrap:anywhere;line-height:1.35}.addr-url:hover{color:#6f31d7;text-decoration:underline}.addr-url:after{content:" ↗";color:#a79fb2;font-size:11px;font-weight:400}
.addr-name-edit summary{display:inline-flex;align-items:center;gap:5px;cursor:pointer;list-style:none;color:#211a34;font-size:13px;font-weight:700;overflow-wrap:anywhere}.addr-name-edit summary::-webkit-details-marker{display:none}.addr-name-edit summary:after{content:"✎";font-size:12px;font-weight:400;color:#9b91a9}.addr-name-edit summary:hover{color:#6f31d7}.addr-name-edit summary:focus-visible{outline:2px solid #6f31d7;outline-offset:3px;border-radius:3px}.addr-name-edit[open] summary{color:#6f31d7}
.addr-meta{display:flex;gap:6px;flex-wrap:wrap}
.addr-name{display:flex;align-items:end;gap:8px;flex-wrap:wrap;margin:4px 0}.addr-name label{display:grid;gap:4px;font-size:11px;font-weight:650;color:#6f6879;flex:1;min-width:150px}.addr-name input{width:100%;padding:7px 9px;border:1px solid #dcd6e3;border-radius:7px;font:inherit;font-size:13px}.addr-name button{padding:7px 10px;font-size:12px}
.addr-ctl{display:flex;align-items:center;gap:10px}
.addr-limit{display:flex;align-items:center;gap:6px}
.addr-limit label{display:flex;align-items:center;gap:6px;font-size:11px;font-weight:650;color:#6f6879;white-space:nowrap}
.addr-limit input{width:74px;padding:6px 8px;border:1px solid #dcd6e3;border-radius:7px;font:inherit;font-size:13px}
.addr-limit button{padding:6px 10px;font-size:12px}
.limit-status{font-size:11px;color:#168351;min-width:0}.limit-status:empty{display:none}.limit-status.error{color:#b42332}
.addr-del{padding:6px 10px!important;font-size:12px!important}
.src-addform textarea{display:block;width:100%;min-height:118px;padding:10px 12px;border:1px solid #dcd6e3;border-radius:9px;font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}
.src-addfoot{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:10px}
.src-limitform label{display:grid;gap:6px;font-size:12px;font-weight:650;color:#45394f}
.src-limitform input{padding:9px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit;width:100%}
.src-limitform .src-limitrow{display:flex;gap:8px;align-items:center;margin-top:8px}
.src-danger{border-color:#f1d2d2!important}.src-danger h2{color:#a42727}
.coupon-settings summary{display:flex;align-items:center;justify-content:space-between;gap:16px;cursor:pointer;list-style:none}.coupon-settings summary::-webkit-details-marker{display:none}.coupon-settings summary h2{margin:0}.coupon-settings summary:focus-visible{outline:2px solid #6d28d9;outline-offset:4px;border-radius:4px}.coupon-settings-chevron{color:#6d28d9;transition:transform .2s}.coupon-settings[open] .coupon-settings-chevron{transform:rotate(180deg)}
@media(max-width:1000px){.src-layout{grid-template-columns:1fr}.src-side{grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}}
@media(max-width:700px){.src-stats{grid-template-columns:1fr 1fr 1fr;gap:8px}.src-stat{padding:10px 11px}.src-stat strong{font-size:17px}.src-stat small{font-size:11px}
.addr-list .row{grid-template-columns:20px minmax(0,1fr)}.addr-ctl{grid-column:2;flex-wrap:wrap}.src-master{width:100%;justify-content:space-between}.src-tools .seg{width:100%;display:grid;grid-template-columns:1fr 1fr}.src-search{min-width:0;width:100%}.src-bulkbar .spacer{display:none}.src-addrs{padding:16px}}
</style>`;

function toggleForm(kind: string, key: string, enabled: number, label: string, extra = '') {
  return `<form method="post" action="/toggle"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="key" value="${esc(key)}">${extra}<input type="hidden" name="enabled" value="${enabled ? '0' : '1'}"><button class="switch ${enabled ? 'on' : ''}" aria-label="${enabled ? 'Desativar' : 'Ativar'} ${esc(label)}" title="${enabled ? 'Desativar' : 'Ativar'}"><span></span></button></form>`;
}

function shell(title: string, body: string) {
  return adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | DescontoBom Manager</title>${STYLE}</head><body><header></header><main>${body}</main></body></html>`, 'sources');
}

const stateChips = (on: string, off: string) => `<span class="chip ok st-on">${on}</span><span class="chip dim st-off">${off}</span>`;
const limitChip = (n: number) => n ? `<span class="chip" title="Ofertas únicas lidas por execução">Até ${fmt(n)}/execução</span>` : '';

const sourceName = (name: string) => name === 'amazon_listagens' ? 'Amazon · listagens' : name === 'cuponomia' ? 'Cuponomia' : name;

function listPage(all: Source[], tab: 'descontos' | 'cupons', badWords: string[] = [], saved = false) {
  const sources = all.filter(s => s.type === tab);
  const active = sources.filter(s => s.enabled).length;
  const total = sources.reduce((n, s) => n + s.total, 0), on = sources.reduce((n, s) => n + s.active, 0), custom = sources.reduce((n, s) => n + s.custom, 0);
  const cards = sources.map(s => {
    const href = `/fonte?source=${encodeURIComponent(s.name)}`;
    const warn = s.total === 0 ? '<span class="chip warn">Sem endereços</span>' : s.active === 0 ? '<span class="chip warn">Nenhum endereço ativo</span>' : '';
    return `<article class="src-card" data-state="${s.enabled ? 'on' : 'off'}"><div class="src-card-top"><div><a class="src-name" href="${href}">${esc(sourceName(s.name))}</a><div class="src-card-meta">${stateChips('Ativa', 'Desativada')}${warn}${limitChip(s.max_offers)}${s.custom ? `<span class="chip dim" title="Adicionados à mão">${plural(s.custom, 'personalizado', 'personalizados')}</span>` : ''}</div></div>${toggleForm('source', s.name, s.enabled, `a fonte ${s.name}`)}</div><div class="src-progress"><div class="src-progress-label"><span>Endereços ativos</span><span><strong>${s.active}</strong> de ${s.total}</span></div><div class="bar"><i style="width:${pct(s.active, s.total)}%"></i></div></div><div class="src-card-foot"><span class="muted">${s.max_offers ? '' : 'Sem limite por execução'}</span><a href="${href}">Gerenciar endereços →</a></div></article>`;
  }).join('');
  const body = `<div class="page-heading"><div><div class="page-kicker">Gerenciamento</div><h1>Fontes de ofertas</h1><p>Gerencie as fontes de descontos e cupons usadas pelas Spiders.</p></div></div>
<nav aria-label="Tipos de fonte" style="display:flex;gap:8px;margin-bottom:20px"><a class="button${tab === 'descontos' ? '' : ' soft'}" href="/fontes?tipo=descontos" ${tab === 'descontos' ? 'aria-current="page"' : ''}>Descontos</a><a class="button${tab === 'cupons' ? '' : ' soft'}" href="/fontes?tipo=cupons" ${tab === 'cupons' ? 'aria-current="page"' : ''}>Cupons</a></nav>
<section class="src-stats" aria-label="Resumo"><div class="src-stat"><small>Fontes ativas</small><strong><span data-count-on="src-grid">${active}</span> <em>de ${sources.length}</em></strong><div class="bar"><i data-bar="src-grid" style="width:${pct(active, sources.length)}%"></i></div></div><div class="src-stat"><small>Endereços ativos</small><strong>${fmt(on)} <em>de ${fmt(total)}</em></strong><div class="bar"><i style="width:${pct(on, total)}%"></i></div></div><div class="src-stat"><small>Personalizados</small><strong>${fmt(custom)}</strong><span class="muted">adicionados à mão</span></div></section>
<div class="notice">As Spiders conectadas recebem estas configurações na próxima sincronização com o Manager.${tab === 'cupons' ? ' <a href="/publicacoes/cupons">Ver cupons coletados →</a>' : ''}</div>
${tab === 'cupons' ? `${saved ? '<div class="success src-flash" role="status">Configurações salvas.</div>' : ''}<details class="panel coupon-settings" style="margin-bottom:20px"><summary><h2>Configurações de cupons</h2><svg class="coupon-settings-chevron" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></summary><p class="sub">Cupons cujo código, título ou descrição contenha qualquer palavra ou expressão abaixo serão ignorados nas próximas coletas. A comparação não diferencia maiúsculas nem acentos.</p><form method="post" action="/fontes?tipo=cupons"><label for="coupon-bad-words" style="display:block;font-size:13px;font-weight:700;margin-bottom:7px">Bad Words</label><textarea id="coupon-bad-words" name="bad_words" rows="5" maxlength="12000" style="display:block;width:100%;padding:10px 12px;border:1px solid #dcd6e3;border-radius:9px;font:inherit;resize:vertical" placeholder="Uma palavra ou expressão por linha">${esc(badWords.join('\n'))}</textarea><p class="muted">Uma palavra ou expressão por linha. Deixe vazio para aceitar todos.</p><button type="submit">Salvar configurações</button></form></details>` : ''}
<div class="src-grid" id="src-grid">${cards}${tab === 'descontos' ? `<article class="src-card"><div class="src-card-top"><div><a class="src-name" href="/fontes/telegram">Telegram</a><div class="src-card-meta"><span class="chip">Grupo privado</span></div></div></div><p class="muted">Receba links enviados ao grupo e acompanhe a fila de processamento.</p><div class="src-card-foot"><span></span><a href="/fontes/telegram">Configurar e ver fila →</a></div></article><article class="src-card"><div class="src-card-top"><div><a class="src-name" href="/fontes/extensao-chrome">Extensão Navegador</a><div class="src-card-meta"><span class="chip">Captura do navegador</span></div></div></div><p class="muted">Receba produtos enviados pela extensão (Chrome ou Firefox; html, print e OpenGraph da página) e acompanhe a fila de processamento.</p><div class="src-card-foot"><span></span><a href="/fontes/extensao-chrome">Configurar e ver fila →</a></div></article>` : ''}</div>`;
  return shell('Fontes', body);
}

function flash(r: string) {
  const a = /^add\.(\d+)\.(\d+)\.(\d+)$/.exec(r), m = /^(del|on|off)\.(\d+)$/.exec(r);
  let msg = '', ok = true;
  if (a) { const [n, dup, bad] = [+a[1], +a[2], +a[3]]; const parts = [plural(n, 'endereço adicionado', 'endereços adicionados')]; if (dup) parts.push(`${dup} já existia${dup === 1 ? '' : 'm'}`); if (bad) parts.push(plural(bad, 'inválido ignorado', 'inválidos ignorados')); msg = parts.join(' · '); ok = n > 0; }
  else if (m) { const n = +m[2], one = n === 1; msg = plural(n, 'endereço', 'endereços') + ' ' + (m[1] === 'del' ? (one ? 'removido' : 'removidos') : m[1] === 'on' ? (one ? 'ativado' : 'ativados') : (one ? 'desativado' : 'desativados')); }
  else if (r === 'limits') msg = 'Limite salvo.';
  else if (r === 'name') msg = 'Nome do endereço salvo.';
  else if (r === 'store') msg = 'Loja do endereço salva.';
  return msg ? `<div class="success src-flash${ok ? '' : ' warn'}" role="status">${msg}</div>` : '';
}

function detailPage(s: Source, addresses: Address[], stores: Store[], result = '') {
  const storeOptions = (selected: string | null) => '<option value="">Selecione a loja</option>' + stores.map(st => `<option value="${esc(st.domain)}" ${st.domain === selected ? 'selected' : ''}>${esc(st.name)}</option>`).join('');
  const src = `<input type="hidden" name="source" value="${esc(s.name)}">`;
  const hidden = (action: string, extra = '') => `${src}<input type="hidden" name="action" value="${action}">${extra}`;
  const items = addresses.map(a => {
    const { host, rest } = split(a.url), u = esc(a.url), urlInput = `<input type="hidden" name="url" value="${u}">`;
    return `<div class="row" data-state="${a.enabled ? 'on' : 'off'}" data-custom="${a.custom ? 1 : 0}" data-search="${esc(a.name)}"><input type="checkbox" name="url" value="${u}" form="bulk-addr" aria-label="Selecionar ${u}"><div class="addr-main"><details class="addr-name-edit"><summary title="Clique para editar o nome">${esc(a.name || host)}</summary><form class="addr-name" method="post" action="/enderecos">${hidden('address_name', urlInput)}<label>Nome (opcional)<input type="text" name="address_name" maxlength="120" value="${esc(a.name)}" placeholder="Ex.: Ofertas de eletrônicos" aria-label="Nome para ${u}"></label><button type="submit">Salvar</button></form></details><a class="addr-url" href="${u}" target="_blank" rel="noopener noreferrer" title="Abrir ${u}">${esc(rest || host)}</a>${s.type === 'cupons' ? `<form class="addr-name" method="post" action="/enderecos">${hidden('address_store', urlInput)}<label>Loja deste endereço<select name="store_domain" required aria-label="Loja para ${u}" style="padding:7px 9px;border:1px solid #dcd6e3;border-radius:7px;font:inherit">${storeOptions(a.store_domain)}</select></label><button type="submit">Salvar loja</button></form>${a.store_domain ? '' : '<span class="chip warn">Selecione uma loja para iniciar a coleta</span>'}` : ''}<div class="addr-meta">${stateChips('Ativo', 'Inativo')}${a.custom ? '<span class="chip">Personalizado</span>' : ''}</div></div><div class="addr-ctl"><form class="addr-limit" method="post" action="/enderecos" data-limit-form>${hidden('address_limit', urlInput)}<label title="Ofertas únicas lidas neste endereço por execução; 0 = sem limite">Máx.<input type="number" name="limit_value" min="0" max="100000" step="1" value="${a.max_offers}" required aria-label="Máximo de ofertas por execução: ${u}"></label><button type="submit" aria-label="Salvar limite de ${u}">Salvar</button><span class="limit-status" role="status" aria-live="polite"></span></form>${toggleForm('url', a.url, a.enabled, a.url, src)}<form method="post" action="/enderecos" data-confirm-msg="Remover este endereço? Essa ação não pode ser desfeita.">${hidden('delete', urlInput)}<button class="danger addr-del" aria-label="Remover ${u}" title="Remover">Remover</button></form></div></div>`;
  }).join('');
  const seg = [['all', 'Todos'], ['on', 'Ativos'], ['off', 'Inativos'], ['custom', 'Personalizados']].map(([v, l], i) => `<button type="button" data-filter-state="addr-list" data-value="${v}" aria-pressed="${i === 0}">${l}</button>`).join('');
  const list = addresses.length ? `<div class="src-tools"><input type="search" class="src-search" data-filter-q="addr-list" placeholder="Buscar nome ou endereço…" aria-label="Buscar nome ou endereço"><div class="seg" role="group" aria-label="Filtrar por situação">${seg}</div><span class="muted" data-filter-count="addr-list"></span></div>
<form id="bulk-addr" class="src-bulkbar" method="post" action="/enderecos" data-bulk>${src}<label><input type="checkbox" data-select-all="bulk-addr" aria-label="Selecionar os endereços visíveis"> Selecionar visíveis</label><span class="muted"><span data-bulk-count>0</span> selecionado(s)</span><span class="spacer"></span><button name="action" value="enable_many" disabled>Ativar</button><button name="action" value="disable_many" disabled>Desativar</button><button class="danger" name="action" value="delete_many" data-confirm-msg="Remover {n} endereço(s) selecionado(s)? Essa ação não pode ser desfeita." disabled>Remover</button></form>
<div id="addr-list" class="addr-list">${items}</div><div class="empty-state" data-filter-none="addr-list" hidden><strong>Nenhum endereço com esses filtros.</strong><p>Limpe a busca ou escolha “Todos”.</p></div>`
    : '<div class="empty-state"><strong>Nenhum endereço ainda.</strong><p>Cole os endereços das listagens desta fonte em “Adicionar endereços”.</p></div>';
  const body = `<div class="src-page" data-state="${s.enabled ? 'on' : 'off'}"><a class="back" href="/fontes?tipo=${s.type === 'cupons' ? 'cupons' : 'descontos'}">← Fontes de ${s.type === 'cupons' ? 'cupons' : 'descontos'}</a>
<div class="src-top"><div><div class="page-kicker">Fonte de ofertas</div><h1>${esc(sourceName(s.name))} ${stateChips('Ativa', 'Desativada')}</h1><p>Endereços que as Spiders leem nesta fonte e quantas ofertas podem tirar de cada um.</p></div><div class="src-master"><span><strong>Fonte ativa</strong><small>Desligada, nenhum endereço é lido.</small></span>${toggleForm('source', s.name, s.enabled, `a fonte ${s.name}`)}</div></div>
${s.type === 'cupons' ? '<div class="notice">Escolha a loja de cada endereço. Uma alteração vale para as próximas coletas; cupons já coletados mantêm a loja anterior.</div>' : ''}${s.name === "amazon_listagens" ? '<div class="notice">Cadastre URLs de páginas de listagem da Amazon. A Spider lê as ofertas em ordem, rolando a listagem até atingir o limite configurado. É necessário usar o Firefox.</div>' : ''}${flash(result)}<div class="notice warn when-off">Fonte desativada: as Spiders ignoram todos os endereços dela, mesmo os ativos.</div>${s.enabled && s.total > 0 && s.active === 0 ? '<div class="notice warn when-on">A fonte está ligada, mas nenhum endereço está ativo: não há nada para ler.</div>' : ''}
<section class="src-stats" aria-label="Resumo"><div class="src-stat"><small>Endereços ativos</small><strong><span data-count-on="addr-list">${s.active}</span> <em>de ${s.total}</em></strong><div class="bar"><i data-bar="addr-list" style="width:${pct(s.active, s.total)}%"></i></div></div><div class="src-stat"><small>Personalizados</small><strong>${s.custom}</strong><span class="muted">adicionados à mão</span></div><div class="src-stat"><small>Limite da fonte</small><strong>${s.max_offers ? fmt(s.max_offers) : 'Sem limite'}</strong><span class="muted">${s.max_offers ? 'ofertas únicas por execução' : 'lê tudo o que encontrar'}</span></div></section>
<div class="src-layout"><section class="panel src-addrs"><div class="src-sechead"><div><h2>Endereços</h2><p class="sub">Ligue, desligue, limite ou remova cada endereço. “Máx.” conta ofertas únicas por execução; 0 = sem limite.</p></div>${addresses.length ? `<div class="src-allbtns"><form method="post" action="/enderecos">${hidden('all')}<button>Ativar todos</button></form><form method="post" action="/enderecos">${hidden('none')}<button>Desativar todos</button></form></div>` : ''}</div>${list}</section>
<aside class="src-side"><section class="panel"><h2>Adicionar endereços</h2><p class="sub">Um por linha, até 300 por vez. Repetidos e inválidos são ignorados.</p><form class="src-addform" method="post" action="/enderecos">${hidden('add_many')}${s.type === 'cupons' ? `<label style="display:block;margin-bottom:12px;font-size:13px;font-weight:650">Loja dos endereços<select name="store_domain" required style="display:block;width:100%;margin-top:6px;padding:9px;border:1px solid #dcd6e3;border-radius:8px">${storeOptions(null)}</select></label>` : ''}<textarea name="urls" rows="5" required data-count-lines="add-count" placeholder="https://…" aria-label="Novos endereços, um por linha"></textarea><div class="src-addfoot"><span class="muted" id="add-count"></span><button>Adicionar</button></div></form></section>
<section class="panel"><h2>Limite da fonte</h2><p class="sub">Máximo de ofertas únicas lidas na fonte inteira a cada execução, antes dos filtros. Vale junto com o “Máx.” de cada endereço. 0 = sem limite.</p><form class="src-limitform" method="post" action="/enderecos" data-limit-form>${hidden('source_limit')}<label>Máximo por execução<input name="source_limit" type="number" min="0" max="100000" step="1" value="${s.max_offers}" required></label><div class="src-limitrow"><button>Salvar limite</button><span class="limit-status" role="status" aria-live="polite"></span></div></form></section>
<section class="panel src-danger"><h2>Excluir fonte</h2><p class="sub">Apaga a fonte e ${plural(s.total, 'seu endereço', 'seus endereços')}. Não pode ser desfeito.</p><form method="post" action="/enderecos" data-confirm-msg="Excluir a fonte ${esc(s.name)} e ${plural(s.total, 'seu endereço', 'todos os seus endereços')}? Essa ação não pode ser desfeita.">${hidden('delete_source')}<button class="danger">Excluir fonte</button></form></section></aside></div></div>`;
  return shell(s.name, body);
}

export async function sourcesPage(request: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url);
  const stats = `SELECT s.name,s.enabled,s.type,COALESCE((SELECT max_offers FROM source_limits l WHERE l.source=s.name),0) AS max_offers,(SELECT COUNT(*) FROM source_urls u WHERE u.source=s.name) AS total,(SELECT COUNT(*) FROM source_urls u WHERE u.source=s.name AND u.enabled=1) AS active,(SELECT COUNT(*) FROM custom_source_urls c WHERE c.source=s.name) AS custom FROM sources s`;
  if (url.pathname === '/fontes') {
    const tab = url.searchParams.get('tipo') === 'cupons' ? 'cupons' : 'descontos';
    if (request.method === 'POST') {
      if (tab !== 'cupons' || request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
      const form = await request.formData();
      const raw = String(form.get('bad_words') || '');
      if (raw.length > 12000) return new Response('Lista muito longa', { status: 400, headers });
      const words = [...new Set(raw.split(/\r?\n/).map(x => x.trim()).filter(Boolean))];
      if (words.length > 300 || words.some(x => x.length > 120)) return new Response('Use até 300 termos de até 120 caracteres.', { status: 400, headers });
      await env.DB.prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind('couponBadWords',JSON.stringify(words)).run();
      return new Response(null,{status:303,headers:{Location:'/fontes?tipo=cupons&salvo=1','Cache-Control':'no-store'}});
    }
    if (request.method !== 'GET') return new Response('Método não permitido', { status: 405, headers });
    const rows = await env.DB.prepare(`${stats} ORDER BY s.enabled DESC, s.name`).all<Source>();
    let words: string[] = [];
    if (tab === 'cupons') {
      const saved = await env.DB.prepare('SELECT value FROM app_settings WHERE key=?').bind('couponBadWords').first<{value:string}>();
      try { const parsed: unknown = JSON.parse(saved?.value || '[]'); if (Array.isArray(parsed)) words = parsed.filter((x): x is string => typeof x === 'string'); } catch { /* lista vazia */ }
    }
    return new Response(listPage(rows.results, tab, words, url.searchParams.has('salvo')), { headers });
  }
  const name = url.searchParams.get('source') || '';
  const source = name ? await env.DB.prepare(`${stats} WHERE s.name=?`).bind(name).first<Source>() : null;
  if (!source) return new Response(shell('Fonte não encontrada', `<a class="back" href="/fontes">← Fontes de ofertas</a><div class="card empty-state"><strong>Fonte não encontrada.</strong><p>Ela pode ter sido excluída.</p></div>`), { status: 404, headers });
  const rows = await env.DB.prepare('SELECT u.url,u.enabled,u.store_domain,COALESCE(l.max_offers,0) AS max_offers,n.name AS name,EXISTS(SELECT 1 FROM custom_source_urls c WHERE c.source=u.source AND c.url=u.url) AS custom FROM source_urls u LEFT JOIN source_url_limits l ON l.source=u.source AND l.url=u.url LEFT JOIN source_url_names n ON n.source=u.source AND n.url=u.url WHERE u.source=? ORDER BY u.enabled DESC, u.url').bind(name).all<Address>();
  const stores = source.type === 'cupons' ? (await env.DB.prepare('SELECT domain,name FROM stores ORDER BY name').all<Store>()).results : [];
  return new Response(detailPage(source, rows.results, stores, url.searchParams.get('r') || ''), { headers });
}
