import { adminify } from './admin';

interface Env { DB: D1Database }
type Source = { name: string; enabled: number; total: number; active: number; custom: number; max_offers: number };
type Address = { url: string; enabled: number; custom: number; max_offers: number };

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const STYLE = `<style>
.muted{color:#817a8b;font-size:12px;overflow-wrap:anywhere}.sub{font-size:13px;margin:5px 0 18px}
.switch{width:44px;height:25px;border:0;border-radius:99px;background:#cfcbd4;padding:3px;cursor:pointer;display:flex;align-items:center}.switch span{width:19px;height:19px;background:white;border-radius:50%;box-shadow:0 1px 3px #0003}.switch.on{background:#7732e3;justify-content:flex-end}.switch:focus-visible{outline:3px solid #ffb934;outline-offset:2px}
.src-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px 0;border-top:1px solid #f0edf3;flex-wrap:wrap}.src-row:first-of-type{border-top:0}
.src-main strong{display:block;font-size:15px;margin-bottom:3px}.src-actions{display:flex;gap:12px;align-items:center}
.src-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:24px}.src-stat{padding:16px 18px}.src-stat small{color:#716a7c;font-size:12px}.src-stat strong{display:block;font-size:24px;margin-top:4px}
.src-section{padding:22px;margin-bottom:20px}.src-section h2{margin:0;font-size:18px}.src-section>.sub{margin-bottom:16px}
.src-head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.src-bulk{display:flex;gap:8px;padding-bottom:10px;flex-wrap:wrap}
.src-add{display:flex;gap:8px;padding:14px 0 0;border-top:1px solid #f0edf3;margin-top:4px}.src-add input{flex:1;min-width:0;padding:10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}
.source-limit-form{display:flex;align-items:end;gap:12px;flex-wrap:wrap}.source-limit-form label,.address-limit{font-size:12px;font-weight:650;color:#45394f}.source-limit-form input,.address-limit input{display:block;width:130px;margin-top:5px;padding:8px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}.address-limit input{width:90px}.address-controls{display:flex;gap:10px;align-items:end;flex-wrap:wrap}.address-limit-form{display:flex;align-items:end;gap:8px;flex-wrap:wrap}.limit-status{font-size:12px;color:#168351;min-height:1em}.limit-status.error{color:#b42332}@media(max-width:600px){.address-controls{width:100%;justify-content:flex-end}.address-limit input{width:85px}}
.src-danger{border-color:#f1d2d2}.src-danger h2{color:#a42727}
.list-filter{display:block;width:100%;max-width:380px;margin:4px 0 10px;padding:10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}
.back{display:inline-block;margin-bottom:14px}
.src-bulkbar button{gap:0!important}.src-bulkbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:6px 0 12px}.src-bulkbar label{display:flex;gap:8px;align-items:center;font-size:13px;font-weight:600;cursor:pointer}
.pick{display:flex;gap:12px;align-items:center;flex:1;min-width:0;cursor:pointer}input[type=checkbox]{width:17px;height:17px;accent-color:#7732e3;flex:none;cursor:pointer}
.src-add textarea{flex:1;min-width:0;padding:10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit;resize:vertical;min-height:84px}.src-add{align-items:flex-start;flex-wrap:wrap}.src-add button{align-self:flex-start}
.src-flash{border-radius:10px;padding:12px 15px;margin-bottom:20px;font-size:13px;background:#e9f7ee;border:1px solid #c6e8d1;color:#1f6b3a}.src-flash.warn{background:#fff6e5;border-color:#f3dfb2;color:#8a5a00}
@media(max-width:700px){.src-stats{grid-template-columns:1fr}}
</style>`;

function toggleForm(kind: string, key: string, enabled: number, extra = '') {
  return `<form method="post" action="/toggle"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="key" value="${esc(key)}">${extra}<input type="hidden" name="enabled" value="${enabled ? '0' : '1'}"><button class="switch ${enabled ? 'on' : ''}" aria-label="${enabled ? 'Desativar' : 'Ativar'} ${esc(key)}" title="${enabled ? 'Desativar' : 'Ativar'}"><span></span></button></form>`;
}

function shell(title: string, body: string) {
  return adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | DescontoBom Manager</title>${STYLE}</head><body><header></header><main>${body}</main></body></html>`, 'sources');
}

function listPage(sources: Source[]) {
  const active = sources.filter(s => s.enabled).length;
  const rows = sources.map(s => `<div class="src-row"><div class="src-main"><strong>${esc(s.name)} <span class="badge">${s.active}/${s.total}</span></strong><span class="muted">${plural(s.active, 'endereço ativo', 'endereços ativos')} de ${s.total}${s.custom ? ` · ${plural(s.custom, 'personalizado', 'personalizados')}` : ''}</span></div><div class="src-actions"><a class="button" href="/fonte?source=${encodeURIComponent(s.name)}">Ver detalhes</a>${toggleForm('source', s.name, s.enabled)}</div></div>`).join('');
  return shell('Fontes', `<div class="page-heading"><div><div class="page-kicker">Gerenciamento</div><h1>Fontes de ofertas</h1><p>Escolha quais fontes estão ativas e abra uma para gerenciar seus endereços.</p></div></div><div class="notice">As Spiders conectadas recebem estas configurações ao sincronizar com o Manager.</div><section class="panel src-section"><h2>Fontes</h2><p class="sub">${active} de ${sources.length} ativas.</p>${rows || '<div class="empty-state"><strong>Nenhuma fonte cadastrada.</strong></div>'}</section>`);
}

function flash(r: string) {
  const a = /^add\.(\d+)\.(\d+)\.(\d+)$/.exec(r), d = /^del\.(\d+)$/.exec(r);
  let msg = '', ok = true;
  if (a) { const [n, dup, bad] = [+a[1], +a[2], +a[3]]; const parts = [plural(n, 'endereço adicionado', 'endereços adicionados')]; if (dup) parts.push(`${dup} já existia${dup === 1 ? '' : 'm'}`); if (bad) parts.push(plural(bad, 'inválido', 'inválidos')); msg = parts.join(' · '); ok = n > 0; }
  else if (d) msg = plural(+d[1], 'endereço removido', 'endereços removidos');
  else if (r === 'limits') msg = 'Limite salvo.';
  return msg ? `<div class="success src-flash${ok ? '' : ' warn'}" role="status">${msg}</div>` : '';
}

function detailPage(s: Source, addresses: Address[], result = '') {
  const hidden = (action: string, extra = '') => `<input type="hidden" name="source" value="${esc(s.name)}"><input type="hidden" name="action" value="${action}">${extra}`;
  const items = addresses.map(a => `<div class="row"><label class="pick"><input type="checkbox" name="url" value="${esc(a.url)}" form="bulk-delete" aria-label="Selecionar ${esc(a.url)}"><span class="muted">${esc(a.url)}${a.custom ? ' <span class="badge">personalizado</span>' : ''}</span></label><div class="address-controls"><form class="address-limit-form" method="post" action="/enderecos" data-limit-form>${hidden('address_limit', `<input type="hidden" name="url" value="${esc(a.url)}">`)}<label class="address-limit">Máx. por execução<input type="number" name="limit_value" min="0" max="100000" step="1" value="${a.max_offers}" required aria-label="Máximo por execução: ${esc(a.url)}"></label><button type="submit" aria-label="Salvar limite de ${esc(a.url)}">Salvar</button><span class="limit-status" role="status" aria-live="polite"></span></form>${toggleForm('url', a.url, a.enabled, `<input type="hidden" name="source" value="${esc(s.name)}">`)}<form method="post" action="/enderecos" data-confirm-msg="Remover este endereço?">${hidden('delete', `<input type="hidden" name="url" value="${esc(a.url)}">`)}<button class="danger" aria-label="Remover ${esc(a.url)}">Remover</button></form></div></div>`).join('');
  const body = `<a class="back" href="/fontes">← Voltar para fontes</a>
<div class="page-heading"><div><div class="page-kicker">Fonte de ofertas</div><h1>${esc(s.name)}</h1><p>Gerencie o estado e os endereços que as Spiders leem nesta fonte.</p></div></div>
${flash(result)}<div class="notice">As alterações de limites passam a valer na próxima execução do crawler.</div>
<section class="src-stats" aria-label="Resumo"><div class="card src-stat"><small>Situação</small><strong>${s.enabled ? 'Ativa' : 'Desativada'}</strong></div><div class="card src-stat"><small>Endereços ativos</small><strong>${s.active} / ${s.total}</strong></div><div class="card src-stat"><small>Personalizados</small><strong>${s.custom}</strong></div></section>
<section class="panel src-section"><div class="src-head"><div><h2>Fonte ativa</h2><p class="sub" style="margin-bottom:0">Desativada, nenhum endereço desta fonte é lido, mesmo os ativos.</p></div>${toggleForm('source', s.name, s.enabled)}</div></section>
<section class="panel src-section"><h2>Limites por execução</h2><p class="sub">Conta ofertas únicas identificadas antes dos filtros. O limite geral considera todos os endereços; o específico considera apenas aquele endereço. Zero significa sem limite. Os contadores recomeçam a cada execução.</p><form class="source-limit-form" method="post" action="/enderecos" data-limit-form>${hidden('source_limit')}<label>Máximo da fonte<input name="source_limit" type="number" min="0" max="100000" step="1" value="${s.max_offers}" required></label><button>Salvar limite da fonte</button><span class="limit-status" role="status" aria-live="polite"></span></form></section>
<section class="panel source src-section"><h2>Endereços</h2><p class="sub">Ative, desative ou remova endereços, um a um ou em lote. Para adicionar vários, cole um por linha. Remover não pode ser desfeito.</p><div class="url-list"><div class="src-bulk"><form method="post" action="/enderecos">${hidden('all')}<button>Ativar todos</button></form><form method="post" action="/enderecos">${hidden('none')}<button>Desativar todos</button></form></div><form id="bulk-delete" class="src-bulkbar" method="post" action="/enderecos" data-bulk data-confirm-msg="Remover {n} endereço(s) selecionado(s)? Essa ação não pode ser desfeita.">${hidden('delete_many')}<label><input type="checkbox" data-select-all="bulk-delete" aria-label="Selecionar todos os endereços visíveis"> Selecionar todos</label><button class="danger" disabled>Remover selecionados (<span data-bulk-count>0</span>)</button></form>${items || '<div class="muted" style="padding:12px 0">Nenhum endereço cadastrado.</div>'}<form class="src-add" method="post" action="/enderecos">${hidden('add_many')}<textarea name="urls" placeholder="Novos endereços, um por linha (https://…)" required aria-label="Novos endereços" rows="3"></textarea><button>Adicionar</button></form></div></section>
<section class="panel src-section src-danger"><h2>Excluir fonte</h2><p class="sub">Apaga a fonte e seus ${plural(s.total, 'endereço', 'endereços')}. Essa ação não pode ser desfeita.</p><form method="post" action="/enderecos" data-confirm-msg="Excluir a fonte ${esc(s.name)} e todos os seus ${s.total} endereços? Essa ação não pode ser desfeita.">${hidden('delete_source')}<button class="danger">Excluir fonte</button></form></section>`;
  return shell(s.name, body);
}

export async function sourcesPage(request: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url);
  const stats = `SELECT s.name,s.enabled,COALESCE((SELECT max_offers FROM source_limits l WHERE l.source=s.name),0) AS max_offers,(SELECT COUNT(*) FROM source_urls u WHERE u.source=s.name) AS total,(SELECT COUNT(*) FROM source_urls u WHERE u.source=s.name AND u.enabled=1) AS active,(SELECT COUNT(*) FROM custom_source_urls c WHERE c.source=s.name) AS custom FROM sources s`;
  if (url.pathname === '/fontes') {
    const rows = await env.DB.prepare(`${stats} ORDER BY s.name`).all<Source>();
    return new Response(listPage(rows.results), { headers });
  }
  const name = url.searchParams.get('source') || '';
  const source = name ? await env.DB.prepare(`${stats} WHERE s.name=?`).bind(name).first<Source>() : null;
  if (!source) return new Response(shell('Fonte não encontrada', `<a class="back" href="/fontes">← Voltar para fontes</a><div class="card empty-state"><strong>Fonte não encontrada.</strong><p>Ela pode ter sido excluída.</p></div>`), { status: 404, headers });
  const rows = await env.DB.prepare('SELECT u.url,u.enabled,COALESCE(l.max_offers,0) AS max_offers,EXISTS(SELECT 1 FROM custom_source_urls c WHERE c.source=u.source AND c.url=u.url) AS custom FROM source_urls u LEFT JOIN source_url_limits l ON l.source=u.source AND l.url=u.url WHERE u.source=? ORDER BY u.url').bind(name).all<Address>();
  return new Response(detailPage(source, rows.results, url.searchParams.get('r') || ''), { headers });
}
