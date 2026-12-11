import { adminify } from './admin';
import { adapters } from './adapters';
import { encrypt } from './crypto';
import { TZ, localParts, parseFilters, parseList, runSchedule, credentialOf, type Env, type Filters, type Schedule } from './dispatch';

type Channel = { id: number; kind: string; name: string; target: string; credential: string | null; enabled: number; created_at: string };
type Log = { id: number; schedule_id: number | null; name: string | null; status: string; detail: string | null; sent_at: string; schedule_name: string | null };
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const FLASH: Record<string, [string, string]> = {
  criado: ['ok', 'Canal cadastrado.'], salvo: ['ok', 'Alterações salvas.'], agendado: ['ok', 'Agendamento salvo.'], removido: ['ok', 'Removido.'],
  teste_ok: ['ok', 'Mensagem de teste enviada ao canal.'], teste_erro: ['err', 'O teste falhou. Veja o motivo no histórico abaixo.'],
  enviado: ['ok', 'Oferta enviada agora.'], vazio: ['err', 'Nenhuma oferta disponível com estes critérios.'], falhou: ['err', 'O envio falhou. Veja o motivo no histórico abaixo.'],
};
const css = `
.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{position:relative}.chip input{position:absolute;opacity:0;inset:0;cursor:pointer}.chip span{display:inline-block;padding:7px 13px;border:1px solid #ddd5e8;border-radius:99px;background:#fff;font-size:13px;font-weight:600;color:#4b3f5c}.chip input:checked+span{background:#7131d8;border-color:#7131d8;color:#fff}.chip input:focus-visible+span{outline:3px solid #ffb934;outline-offset:2px}
.ch-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px}.ch-card{padding:20px;display:flex;flex-direction:column;gap:12px}.ch-card h2{margin:0;font-size:17px}.ch-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}.actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.actions form{margin:0}
.cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px}.cal-day{background:#faf8fd;border:1px solid #ece8f0;border-radius:12px;min-height:150px;padding:10px 8px}.cal-day.today{background:#f4edfd;border-color:#c9a9f5}.cal-day h3{margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:.8px;color:#82798e;text-align:center}.cal-day.today h3{color:#6830bf}.ev{display:block;border-left:4px solid;border-radius:7px;padding:5px 7px;margin-bottom:6px;font-size:12px;line-height:1.3;text-decoration:none;color:#2b2038}.ev b{display:block;font-size:13px}.ev.off{opacity:.45;text-decoration:line-through}.cal-empty{color:#b3abbd;font-size:12px;text-align:center;margin-top:18px}
.sched{display:grid;grid-template-columns:1fr auto;gap:12px;align-items:center;padding:16px 0;border-top:1px solid #f0edf3}.sched h3{margin:0 0 4px;font-size:15px}.sched .muted{display:block;margin-top:3px}.dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:7px}
.f label.lbl{display:block;font-weight:650;font-size:12px;color:#45394f;margin:0 0 6px}.f input[type=text],.f input[type=number],.f input[type=time],.f select{width:100%;padding:10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit;background:#fff}.f .block{margin-bottom:20px}.f .two{display:grid;grid-template-columns:1fr 1fr;gap:14px}.f .three{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.f fieldset{border:1px solid #e9e5ef;border-radius:12px;padding:16px;margin:0 0 20px}.f legend{font-weight:700;font-size:13px;padding:0 6px}.hint{font-size:12px;color:#82798e;margin-top:5px}.presets{display:flex;gap:6px;margin-top:8px}.presets button,.timeadd button{padding:6px 10px;background:#f4edfd;color:#6830bf}.timeadd{display:flex;gap:8px;margin-top:8px;max-width:260px}.f:has(input[name=mode][value=latest]:checked) .filters{display:none}.radios{display:flex;gap:10px;flex-wrap:wrap}.radios .chip span{padding:10px 16px;border-radius:10px}
.st{font-size:11px;padding:3px 8px;border-radius:20px;font-weight:700}.st.sent{background:#e6f6ec;color:#17713a}.st.error{background:#ffe9ec;color:#b43c4c}.st.skipped{background:#f1eef5;color:#6d6478}.flash{padding:12px 16px;border-radius:10px;margin-bottom:20px;font-weight:600}.flash.ok{background:#e6f6ec;color:#17713a}.flash.err{background:#ffe9ec;color:#b43c4c}
@media(max-width:900px){.cal{grid-template-columns:1fr 1fr}.f .two,.f .three{grid-template-columns:1fr}.sched{grid-template-columns:1fr}}`;
const layout = (title: string, content: string) => adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | DescontoBom Manager</title><style>${css}</style></head><body><header></header><main>${content}<script src="/canais.js" defer></script></main></body></html>`, 'channels');
const redirect = (to: string) => new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store' } });
const hue = (id: number) => (id * 67) % 360;
const color = (id: number) => `background:hsl(${hue(id)} 70% 94%);border-color:hsl(${hue(id)} 55% 48%)`;
const fmtDate = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const slug = (x: string) => x.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]+/g, '');
const daysText = (days: string) => { const d = parseList(days).map(Number).sort(); if (d.length === 7) return 'Todos os dias'; if (d.join() === '1,2,3,4,5') return 'Segunda a sexta'; if (d.join() === '0,6') return 'Fins de semana'; return d.map(x => DAYS[x]).join(', '); };
function describe(s: Schedule) {
  const f: Filters = parseFilters(s.filters);
  if (s.mode === 'latest') return 'Oferta mais recente';
  const p: string[] = [];
  if (f.categories?.length) p.push(`${f.categories.length} categoria(s)`);
  if (f.tags?.length) p.push(`tags: ${f.tags.join(', ')}`);
  if (f.stores?.length) p.push(`${f.stores.length} loja(s)`);
  if (f.minPrice != null || f.maxPrice != null) p.push(`preço ${f.minPrice != null ? 'de R$ ' + f.minPrice : ''}${f.maxPrice != null ? ' até R$ ' + f.maxPrice : ''}`.trim());
  if (f.minDiscount != null) p.push(`desconto ≥ ${f.minDiscount}%`);
  const sort = f.sort === 'discount' ? 'maior desconto' : f.sort === 'price' ? 'menor preço' : 'mais recentes';
  return `Filtrado (${p.join(' · ') || 'sem filtros'}) · ${sort}`;
}
async function getChannel(env: Env, id: number) { return env.DB.prepare('SELECT * FROM channels WHERE id=?').bind(id).first<Channel>(); }
const kindOptions = (sel = '') => Object.values(adapters).map(a => `<option value="${a.kind}"${a.kind === sel ? ' selected' : ''}>${esc(a.label)}</option>`).join('');

function listPage(channels: (Channel & { schedules: number })[], flash: string) {
  const f = FLASH[flash];
  return layout('Canais', `<div class="page-heading"><div><div class="page-kicker">Distribuição</div><h1>Canais de envio</h1><p>Cadastre canais e agende o envio automático das ofertas.</p></div></div>${f ? `<div class="flash ${f[0]}">${f[1]}</div>` : ''}
<div class="ch-grid">${channels.map(c => `<section class="card ch-card"><div class="ch-top"><div><h2>${esc(c.name)}</h2><span class="muted">${esc(adapters[c.kind]?.label || c.kind)} · ${esc(c.target)}</span></div><form method="post" action="/canais/${c.id}/toggle"><input type="hidden" name="enabled" value="${c.enabled ? 0 : 1}"><button class="switch ${c.enabled ? 'on' : ''}" aria-label="${c.enabled ? 'Pausar' : 'Ativar'} ${esc(c.name)}" title="${c.enabled ? 'Pausar' : 'Ativar'}"><span></span></button></form></div><div class="muted">${c.schedules} agendamento(s)${c.enabled ? '' : ' · canal pausado'}</div><div class="actions"><a class="primary-link" href="/canais/${c.id}">Agendamentos →</a></div></section>`).join('') || '<p class="muted">Nenhum canal cadastrado ainda.</p>'}</div>
<section class="panel f" style="margin-top:24px"><h2>Novo canal</h2><p class="sub">O token fica criptografado e não é exibido depois de salvo. No Telegram, adicione o bot como administrador do canal.</p>
<form method="post" action="/canais"><div class="two block"><div><label class="lbl" for="kind">Tipo</label><select id="kind" name="kind">${kindOptions()}</select></div><div><label class="lbl" for="name">Nome</label><input id="name" type="text" name="name" maxlength="80" required placeholder="Canal principal"></div></div>
<div class="two block"><div><label class="lbl" for="target">Destino (@canal ou ID do chat)</label><input id="target" type="text" name="target" maxlength="60" required placeholder="@amadeuspromo"></div><div><label class="lbl" for="credential">Token do bot</label><input id="credential" type="password" name="credential" autocomplete="new-password" required></div></div><button>Cadastrar canal</button></form></section>`);
}

function calendar(schedules: Schedule[]) {
  const today = localParts(new Date()).dow;
  return `<div class="cal" role="list" aria-label="Agenda semanal">${DAYS.map((name, d) => {
    const evs = schedules.flatMap(s => parseList(s.days).map(Number).includes(d) ? parseList(s.times).map(t => ({ t, s })) : []).sort((a, b) => a.t.localeCompare(b.t));
    return `<div class="cal-day${d === today ? ' today' : ''}" role="listitem"><h3>${name}</h3>${evs.map(e => `<a class="ev${e.s.enabled ? '' : ' off'}" style="${color(e.s.id)}" href="/canais/${e.s.channel_id}/agendamentos/${e.s.id}" title="${esc(describe(e.s))}"><b>${e.t}</b>${esc(e.s.name)}</a>`).join('') || '<div class="cal-empty">—</div>'}</div>`;
  }).join('')}</div>`;
}

function detailPage(ch: Channel, schedules: Schedule[], logs: Log[], flash: string) {
  const f = FLASH[flash];
  return layout(ch.name, `<a class="back-link" href="/canais">← Canais</a><div class="page-heading"><div><div class="page-kicker">${esc(adapters[ch.kind]?.label || ch.kind)} · ${esc(ch.target)}</div><h1>${esc(ch.name)}${ch.enabled ? '' : ' <span class="badge">pausado</span>'}</h1><p>Horários no fuso de Brasília. As ofertas já enviadas a este canal não se repetem.</p></div><div class="actions"><form method="post" action="/canais/${ch.id}/teste"><button class="button" style="background:#f4edfd;color:#6830bf">Enviar teste</button></form><a class="primary-link" href="/canais/${ch.id}/agendamentos/novo">+ Novo agendamento</a></div></div>
${f ? `<div class="flash ${f[0]}">${f[1]}</div>` : ''}
<section class="panel"><h2>Agenda da semana</h2><p class="sub">Cada bloco é um envio recorrente. Clique para editar.</p>${calendar(schedules)}</section>
<section class="panel" style="margin-top:20px"><h2>Agendamentos</h2>${schedules.map(s => `<div class="sched"><div><h3><span class="dot" style="background:hsl(${hue(s.id)} 55% 48%)"></span>${esc(s.name)}${s.enabled ? '' : ' <span class="badge">pausado</span>'}</h3><span class="muted">${daysText(s.days)} · ${esc(parseList(s.times).join(', '))} · ${s.item_count} oferta(s) por envio</span><span class="muted">${esc(describe(s))}</span></div><div class="actions"><form method="post" action="/canais/${ch.id}/agendamentos/${s.id}/toggle"><input type="hidden" name="enabled" value="${s.enabled ? 0 : 1}"><button class="switch ${s.enabled ? 'on' : ''}" aria-label="${s.enabled ? 'Pausar' : 'Ativar'} ${esc(s.name)}"><span></span></button></form><form method="post" action="/canais/${ch.id}/agendamentos/${s.id}/enviar"><button class="button" style="background:#f4edfd;color:#6830bf">Enviar agora</button></form><a class="button" href="/canais/${ch.id}/agendamentos/${s.id}">Editar</a><a class="button danger" href="/canais/${ch.id}/agendamentos/${s.id}/excluir">Excluir</a></div></div>`).join('') || '<p class="muted">Nenhum agendamento ainda. Crie o primeiro com “+ Novo agendamento”.</p>'}</section>
<section class="panel" style="margin-top:20px"><h2>Histórico recente</h2>${logs.map(l => `<div class="row"><div><strong>${esc(l.name || (l.status === 'skipped' ? 'Sem oferta disponível' : 'Envio'))}</strong><span class="muted">${fmtDate(l.sent_at)} · ${esc(l.schedule_name || 'Manual')}${l.detail ? ' · ' + esc(l.detail) : ''}</span></div><span class="st ${esc(l.status)}">${l.status === 'sent' ? 'Enviado' : l.status === 'error' ? 'Erro' : 'Sem oferta'}</span></div>`).join('') || '<p class="muted">Nada enviado ainda.</p>'}</section>
<section class="panel f" style="margin-top:20px"><h2>Configurações do canal</h2><form method="post" action="/canais/${ch.id}/editar"><div class="two block"><div><label class="lbl" for="n">Nome</label><input id="n" type="text" name="name" value="${esc(ch.name)}" maxlength="80" required></div><div><label class="lbl" for="t">Destino</label><input id="t" type="text" name="target" value="${esc(ch.target)}" maxlength="60" required></div></div><div class="block"><label class="lbl" for="c">${esc(adapters[ch.kind]?.credentialLabel || 'Credencial')}</label><input id="c" type="password" name="credential" autocomplete="new-password" placeholder="Credencial cadastrada · deixe vazio para manter"></div><div class="actions"><button>Salvar</button><a class="button danger" href="/canais/${ch.id}/excluir">Excluir canal</a></div></form></section>`);
}

function scheduleForm(ch: Channel, s: Schedule | null, categories: { name: string; slug: string }[], stores: { id: number; name: string }[]) {
  const f: Filters = s ? parseFilters(s.filters) : {};
  const days = new Set(s ? parseList(s.days).map(Number) : [1, 2, 3, 4, 5]);
  const mode = s?.mode || 'latest';
  const act = s ? `/canais/${ch.id}/agendamentos/${s.id}` : `/canais/${ch.id}/agendamentos`;
  return layout(s ? 'Editar agendamento' : 'Novo agendamento', `<a class="back-link" href="/canais/${ch.id}">← ${esc(ch.name)}</a><div class="page-kicker">Agendamento de envio</div><h1>${s ? 'Editar agendamento' : 'Novo agendamento'}</h1><p>Canal: ${esc(ch.name)} (${esc(ch.target)})</p>
<form class="card f" style="padding:24px;margin-top:20px" method="post" action="${act}">
<div class="block"><label class="lbl" for="name">Nome do agendamento</label><input id="name" type="text" name="name" maxlength="80" required value="${esc(s?.name || 'Ofertas do dia')}"></div>
<fieldset><legend>Quando</legend><div class="block"><label class="lbl">Dias da semana</label><div class="chips" id="days">${DAYS.map((d, i) => `<label class="chip"><input type="checkbox" name="day" value="${i}"${days.has(i) ? ' checked' : ''}><span>${d}</span></label>`).join('')}</div><div class="presets" id="day-presets"></div></div>
<div class="two"><div><label class="lbl" for="times">Horários (HH:MM, separados por vírgula)</label><input id="times" type="text" name="times" required value="${esc(s?.times || '09:00, 12:00, 18:00')}" placeholder="09:00, 12:30, 18:00"><div class="hint">Fuso de Brasília. Até 24 horários por dia.</div><div class="timeadd" id="timeadd"></div></div><div><label class="lbl" for="count">Ofertas por envio</label><input id="count" type="number" name="count" min="1" max="5" value="${s?.item_count || 1}"><div class="hint">Quantas ofertas são enviadas em cada horário.</div></div></div></fieldset>
<fieldset><legend>Quais ofertas</legend><div class="radios block"><label class="chip"><input type="radio" name="mode" value="latest"${mode === 'latest' ? ' checked' : ''}><span>Mais recente</span></label><label class="chip"><input type="radio" name="mode" value="filtered"${mode === 'filtered' ? ' checked' : ''}><span>Escolher com filtros</span></label></div>
<div class="filters"><div class="block"><label class="lbl">Categorias</label><div class="chips">${categories.map(c => `<label class="chip"><input type="checkbox" name="category" value="${esc(c.slug)}"${f.categories?.includes(c.slug) ? ' checked' : ''}><span>${esc(c.name)}</span></label>`).join('') || '<span class="muted">Catálogo indisponível agora.</span>'}</div></div>
<div class="block"><label class="lbl">Lojas</label><div class="chips">${stores.map(c => `<label class="chip"><input type="checkbox" name="store" value="${c.id}"${f.stores?.includes(c.id) ? ' checked' : ''}><span>${esc(c.name)}</span></label>`).join('')}</div></div>
<div class="block"><label class="lbl" for="tags">Tags (separadas por vírgula)</label><input id="tags" type="text" name="tags" value="${esc((f.tags || []).join(', '))}" placeholder="notebook, ssd"><div class="hint">Com mais de uma tag, vale qualquer uma delas.</div></div>
<div class="three block"><div><label class="lbl" for="minp">Preço mínimo (R$)</label><input id="minp" type="number" name="min_price" min="0" step="0.01" value="${f.minPrice ?? ''}"></div><div><label class="lbl" for="maxp">Preço máximo (R$)</label><input id="maxp" type="number" name="max_price" min="0" step="0.01" value="${f.maxPrice ?? ''}"></div><div><label class="lbl" for="mind">Desconto mínimo (%)</label><input id="mind" type="number" name="min_discount" min="0" max="100" step="1" value="${f.minDiscount ?? ''}"></div></div>
<div class="block"><label class="lbl" for="sort">Ordem de escolha</label><select id="sort" name="sort"><option value="recent"${f.sort !== 'discount' && f.sort !== 'price' ? ' selected' : ''}>Mais recentes primeiro</option><option value="discount"${f.sort === 'discount' ? ' selected' : ''}>Maior desconto primeiro</option><option value="price"${f.sort === 'price' ? ' selected' : ''}>Menor preço primeiro</option></select></div></div>
<div><label class="lbl" for="age">Idade máxima da oferta (horas)</label><input id="age" type="number" name="max_age" min="1" max="720" value="${f.maxAgeHours ?? (s ? '' : 48)}" placeholder="sem limite"><div class="hint">Evita enviar ofertas antigas quando não há novidades. Deixe vazio para não limitar.</div></div></fieldset>
<label class="chip" style="display:inline-block;margin-bottom:20px"><input type="checkbox" name="enabled" value="1"${!s || s.enabled ? ' checked' : ''}><span>Agendamento ativo</span></label>
<div class="actions"><button>${s ? 'Salvar alterações' : 'Criar agendamento'}</button><a class="button" style="background:#f4edfd;color:#6830bf" href="/canais/${ch.id}">Cancelar</a></div></form>`);
}

const confirmPage = (title: string, text: string, action: string, back: string) => layout(title, `<a class="back-link" href="${back}">← Voltar</a><h1>${esc(title)}</h1><p>${esc(text)}</p><form method="post" action="${action}" style="margin-top:20px" class="actions"><button class="danger">Excluir</button><a class="button" href="${back}">Cancelar</a></form>`);

function parseSchedule(data: FormData): { name: string; days: string; times: string; mode: 'latest' | 'filtered'; filters: Filters; count: number; enabled: number } | string {
  const name = String(data.get('name') || '').trim();
  if (!name || name.length > 80) return 'Informe um nome de até 80 caracteres.';
  const days = [...new Set(data.getAll('day').map(String))].filter(d => /^[0-6]$/.test(d)).sort();
  if (!days.length) return 'Escolha ao menos um dia da semana.';
  const times = [...new Set(parseList(String(data.get('times') || '')).map(t => /^\d:\d\d$/.test(t) ? '0' + t : t))].sort();
  if (!times.length || times.length > 24 || !times.every(t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) return 'Informe horários válidos no formato HH:MM (ex.: 09:00, 18:30).';
  const count = Number(data.get('count') || 1);
  if (!Number.isInteger(count) || count < 1 || count > 5) return 'Ofertas por envio deve ser de 1 a 5.';
  const mode = data.get('mode') === 'filtered' ? 'filtered' : 'latest';
  const num = (k: string) => { const v = String(data.get(k) || '').trim(); return v === '' ? undefined : Number(v); };
  const f: Filters = {};
  const age = num('max_age'); if (age != null) { if (!Number.isFinite(age) || age < 1 || age > 720) return 'Idade máxima deve ser de 1 a 720 horas.'; f.maxAgeHours = age; }
  if (mode === 'filtered') {
    const cats = data.getAll('category').map(String); if (!cats.every(c => /^[a-z0-9-]{1,100}$/.test(c)) || cats.length > 100) return 'Categorias inválidas.'; if (cats.length) f.categories = cats;
    const stores = data.getAll('store').map(String); if (!stores.every(c => /^[1-9]\d{0,9}$/.test(c)) || stores.length > 100) return 'Lojas inválidas.'; if (stores.length) f.stores = stores.map(Number);
    const tags = [...new Set(parseList(String(data.get('tags') || '').replace(/;/g, ',')).map(slug).filter(x => x.length >= 2))]; if (tags.length > 30 || tags.some(t => t.length > 100)) return 'Tags inválidas.'; if (tags.length) f.tags = tags;
    for (const [k, key, max] of [['min_price', 'minPrice', 1e7], ['max_price', 'maxPrice', 1e7], ['min_discount', 'minDiscount', 100]] as const) { const v = num(k); if (v != null) { if (!Number.isFinite(v) || v < 0 || v > max) return 'Confira os valores de preço e desconto.'; (f as Record<string, number>)[key] = v; } }
    if (f.minPrice != null && f.maxPrice != null && f.minPrice > f.maxPrice) return 'O preço mínimo não pode ser maior que o máximo.';
    const sort = String(data.get('sort') || 'recent'); if (sort === 'discount' || sort === 'price') f.sort = sort;
  }
  return { name, days: days.join(','), times: times.join(','), mode, filters: f, count, enabled: data.get('enabled') ? 1 : 0 };
}

export const channelsScript = String.raw`(() => {
 'use strict';
 const $ = s => document.querySelector(s);
 const days = $('#days'), presets = $('#day-presets');
 if (days && presets) {
  const set = list => days.querySelectorAll('input').forEach(i => { i.checked = list.includes(Number(i.value)); });
  for (const [label, list] of [['Todos os dias', [0,1,2,3,4,5,6]], ['Segunda a sexta', [1,2,3,4,5]], ['Fins de semana', [0,6]]]) {
   const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.addEventListener('click', () => set(list)); presets.appendChild(b);
  }
 }
 const times = $('#times'), box = $('#timeadd');
 if (times && box) {
  const t = document.createElement('input'); t.type = 'time'; t.setAttribute('aria-label', 'Escolher horário');
  const b = document.createElement('button'); b.type = 'button'; b.textContent = '+ Adicionar';
  b.addEventListener('click', () => {
   if (!t.value) return;
   const cur = times.value.split(',').map(x => x.trim()).filter(Boolean);
   if (!cur.includes(t.value)) cur.push(t.value);
   times.value = cur.sort().join(', '); t.value = '';
  });
  box.append(t, b);
 }
})();`;

export async function channels(request: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  const html = (body: string, status = 200) => new Response(body, { status, headers });
  const bad = (msg: string, back = '/canais') => html(layout('Dados inválidos', `<a class="back-link" href="${back}">← Voltar</a><h1>Não foi possível salvar</h1><p>${esc(msg)}</p>`), 400);
  if (method === 'POST' && request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });

  if (path === '/canais' && method === 'GET') {
    const rows = await env.DB.prepare('SELECT c.*,(SELECT COUNT(*) FROM send_schedules s WHERE s.channel_id=c.id) AS schedules FROM channels c ORDER BY c.id').all<Channel & { schedules: number }>();
    return html(listPage(rows.results, url.searchParams.get('msg') || ''));
  }
  if (path === '/canais' && method === 'POST') {
    const d = await request.formData(); const kind = String(d.get('kind') || ''), name = String(d.get('name') || '').trim(), target = String(d.get('target') || '').trim(), token = String(d.get('credential') || '').trim();
    const adapter = adapters[kind];
    if (!adapter) return bad('Tipo de canal inválido.');
    if (!name || name.length > 80) return bad('Informe um nome de até 80 caracteres.');
    const tErr = adapter.validateTarget(target); if (tErr) return bad(tErr);
    if (!token || token.length > 500) return bad('Informe a credencial do canal.');
    if (!env.SETTINGS_ENCRYPTION_KEY) return html('Chave de criptografia não configurada. Nada foi salvo.', 503);
    const v = await adapter.verify(token); if (!v.ok) return bad('O Telegram recusou o token: ' + (v.error || 'erro desconhecido'));
    const r = await env.DB.prepare('INSERT INTO channels(kind,name,target,credential,enabled,created_at) VALUES(?,?,?,?,1,?)').bind(kind, name, target, await encrypt(token, env.SETTINGS_ENCRYPTION_KEY), new Date().toISOString()).run();
    return redirect(`/canais/${r.meta.last_row_id}?msg=criado`);
  }

  const m = path.match(/^\/canais\/(\d+)(?:\/(toggle|teste|editar|excluir|agendamentos)(?:\/(novo|\d+)(?:\/(toggle|enviar|excluir))?)?)?$/);
  if (!m) return new Response('Não encontrado', { status: 404, headers });
  const id = Number(m[1]), action = m[2], sub = m[3], subAction = m[4];
  const ch = await getChannel(env, id);
  if (!ch) return new Response('Canal não encontrado', { status: 404, headers });
  const back = `/canais/${id}`;

  if (!action && method === 'GET') {
    const [schedules, logs] = await Promise.all([
      env.DB.prepare('SELECT * FROM send_schedules WHERE channel_id=? ORDER BY id').bind(id).all<Schedule>(),
      env.DB.prepare('SELECT l.id,l.schedule_id,l.name,l.status,l.detail,l.sent_at,s.name AS schedule_name FROM send_log l LEFT JOIN send_schedules s ON s.id=l.schedule_id WHERE l.channel_id=? ORDER BY l.id DESC LIMIT 15').bind(id).all<Log>(),
    ]);
    return html(detailPage(ch, schedules.results, logs.results, url.searchParams.get('msg') || ''));
  }
  if (action === 'toggle' && method === 'POST') {
    const e = (await request.formData()).get('enabled'); if (e !== '0' && e !== '1') return bad('Dados inválidos.');
    await env.DB.prepare('UPDATE channels SET enabled=? WHERE id=?').bind(Number(e), id).run(); return redirect('/canais');
  }
  if (action === 'teste' && method === 'POST') {
    const adapter = adapters[ch.kind]; let r: { ok: boolean; error?: string };
    try { r = await adapter.test(ch.target, await credentialOf(env, ch)); } catch (e) { r = { ok: false, error: (e as Error).message }; }
    await env.DB.prepare('INSERT INTO send_log(schedule_id,channel_id,name,status,detail,sent_at) VALUES(NULL,?,?,?,?,?)').bind(id, 'Teste de conexão', r.ok ? 'sent' : 'error', (r.error || '').slice(0, 300), new Date().toISOString()).run();
    return redirect(`${back}?msg=${r.ok ? 'teste_ok' : 'teste_erro'}`);
  }
  if (action === 'editar' && method === 'POST') {
    const d = await request.formData(); const name = String(d.get('name') || '').trim(), target = String(d.get('target') || '').trim(), token = String(d.get('credential') || '').trim();
    const tErr = adapters[ch.kind]?.validateTarget(target); if (!name || name.length > 80) return bad('Informe um nome de até 80 caracteres.', back); if (tErr) return bad(tErr, back);
    if (token) {
      if (!env.SETTINGS_ENCRYPTION_KEY) return html('Chave de criptografia não configurada. Nada foi salvo.', 503);
      const v = await adapters[ch.kind].verify(token); if (!v.ok) return bad('Token recusado: ' + (v.error || 'erro desconhecido'), back);
      await env.DB.prepare('UPDATE channels SET name=?,target=?,credential=? WHERE id=?').bind(name, target, await encrypt(token, env.SETTINGS_ENCRYPTION_KEY), id).run();
    } else await env.DB.prepare('UPDATE channels SET name=?,target=? WHERE id=?').bind(name, target, id).run();
    return redirect(`${back}?msg=salvo`);
  }
  if (action === 'excluir') {
    if (method === 'GET') return html(confirmPage('Excluir canal?', `O canal ${ch.name} e todos os seus agendamentos e o histórico de envios serão apagados. Isso não pode ser desfeito.`, `${back}/excluir`, back));
    await env.DB.batch([env.DB.prepare('DELETE FROM schedule_runs WHERE schedule_id IN (SELECT id FROM send_schedules WHERE channel_id=?)').bind(id), env.DB.prepare('DELETE FROM send_log WHERE channel_id=?').bind(id), env.DB.prepare('DELETE FROM send_schedules WHERE channel_id=?').bind(id), env.DB.prepare('DELETE FROM channels WHERE id=?').bind(id)]);
    return redirect('/canais?msg=removido');
  }

  if (action === 'agendamentos') {
    if (!sub && method === 'POST') { // criar
      const p = parseSchedule(await request.formData()); if (typeof p === 'string') return bad(p, `${back}/agendamentos/novo`);
      await env.DB.prepare('INSERT INTO send_schedules(channel_id,name,days,times,mode,filters,item_count,enabled,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id, p.name, p.days, p.times, p.mode, JSON.stringify(p.filters), p.count, p.enabled, new Date().toISOString()).run();
      return redirect(`${back}?msg=agendado`);
    }
    if (sub === 'novo' && method === 'GET') {
      const [cats, stores] = await Promise.all([
        env.CATALOG_DB.prepare('SELECT name,slug FROM categories WHERE deleted_at IS NULL ORDER BY name LIMIT 200').all<{ name: string; slug: string }>().catch(() => ({ results: [] })),
        env.CATALOG_DB.prepare('SELECT id,name FROM stores WHERE deleted_at IS NULL ORDER BY name LIMIT 200').all<{ id: number; name: string }>().catch(() => ({ results: [] })),
      ]);
      return html(scheduleForm(ch, null, cats.results, stores.results));
    }
    const sid = Number(sub);
    const s = await env.DB.prepare('SELECT * FROM send_schedules WHERE id=? AND channel_id=?').bind(sid, id).first<Schedule>();
    if (!s) return new Response('Agendamento não encontrado', { status: 404, headers });
    if (!subAction && method === 'GET') {
      const [cats, stores] = await Promise.all([
        env.CATALOG_DB.prepare('SELECT name,slug FROM categories WHERE deleted_at IS NULL ORDER BY name LIMIT 200').all<{ name: string; slug: string }>().catch(() => ({ results: [] })),
        env.CATALOG_DB.prepare('SELECT id,name FROM stores WHERE deleted_at IS NULL ORDER BY name LIMIT 200').all<{ id: number; name: string }>().catch(() => ({ results: [] })),
      ]);
      return html(scheduleForm(ch, s, cats.results, stores.results));
    }
    if (!subAction && method === 'POST') {
      const p = parseSchedule(await request.formData()); if (typeof p === 'string') return bad(p, `${back}/agendamentos/${sid}`);
      await env.DB.prepare('UPDATE send_schedules SET name=?,days=?,times=?,mode=?,filters=?,item_count=?,enabled=? WHERE id=?').bind(p.name, p.days, p.times, p.mode, JSON.stringify(p.filters), p.count, p.enabled, sid).run();
      return redirect(`${back}?msg=agendado`);
    }
    if (subAction === 'toggle' && method === 'POST') {
      const e = (await request.formData()).get('enabled'); if (e !== '0' && e !== '1') return bad('Dados inválidos.', back);
      await env.DB.prepare('UPDATE send_schedules SET enabled=? WHERE id=?').bind(Number(e), sid).run(); return redirect(back);
    }
    if (subAction === 'enviar' && method === 'POST') {
      const r = await runSchedule(env, s, ch);
      return redirect(`${back}?msg=${r.sent ? 'enviado' : r.message.startsWith('Nenhuma oferta') ? 'vazio' : 'falhou'}`);
    }
    if (subAction === 'excluir') {
      if (method === 'GET') return html(confirmPage('Excluir agendamento?', `O agendamento ${s.name} deixará de enviar ofertas. O histórico é mantido.`, `${back}/agendamentos/${sid}/excluir`, back));
      await env.DB.batch([env.DB.prepare('DELETE FROM schedule_runs WHERE schedule_id=?').bind(sid), env.DB.prepare('DELETE FROM send_schedules WHERE id=?').bind(sid)]);
      return redirect(`${back}?msg=removido`);
    }
  }
  return new Response('Método não permitido', { status: 405, headers });
}
