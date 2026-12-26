// Melhorias de UX compartilhadas por todas as telas do backoffice (servido em /ui.js; o CSP só aceita scripts do próprio domínio).
// Sem dependências. Cada recurso é opcional: se a marcação esperada não existir na tela, ele simplesmente não age.
export const uiScript = String.raw`(() => {
 'use strict';
 const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
 const plain = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

 // --- Avisos temporários (erros e confirmações curtas) ---
 let box;
 function toast(message, kind) {
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
  const t = document.createElement('div'); t.className = 'toast' + (kind ? ' ' + kind : ''); t.textContent = message; box.appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, kind === 'error' ? 5000 : 2200);
 }

 // --- Limites da fonte: salva cada campo sem perder edições nos demais ---
 document.addEventListener('submit', async e => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-limit-form')) return;
  e.preventDefault();
  const button = $('button[type=submit], button:not([type])', form), status = $('.limit-status', form);
  if (!button || button.disabled) return;
  const input = $('input[type=number]', form), submitted = input && input.value;
  button.disabled = true;
  if (status) { status.textContent = 'Salvando…'; status.classList.remove('error'); }
  try {
   const response = await fetch(form.getAttribute('action'), { method: 'POST', body: new FormData(form), credentials: 'same-origin', redirect: 'follow' });
   if (!response.ok) throw new Error((await response.text()).slice(0, 200) || 'Não foi possível salvar.');
   if (status) status.textContent = input && input.value !== submitted ? 'Alteração pendente' : 'Salvo';
   toast('Limite salvo.');
  } catch (error) {
   if (status) { status.textContent = 'Erro ao salvar'; status.classList.add('error'); }
   toast(error.message || 'Não foi possível salvar.', 'error');
  } finally { button.disabled = false; }
 });

 // --- Interruptores: salvam sem recarregar a página (a posição de rolagem e os blocos abertos são preservados) ---
 function recount(form, kind) {
  const sw = $('.switch', form), holder = form.closest('[data-state]');
  if (sw && holder) holder.setAttribute('data-state', sw.classList.contains('on') ? 'on' : 'off');
  refreshCounts();
  if (kind === 'store') {
   const panel = form.closest('.panel'), sub = panel && $('.sub', panel);
   if (!sub) return;
   const all = $$('.switch', panel), on = all.filter(b => b.classList.contains('on')).length;
   sub.textContent = sub.textContent.replace(/\d+ de \d+ ativas/, on + ' de ' + all.length + ' ativas');
  } else if (kind === 'url') {
   const source = form.closest('.source'), badge = source && $('.source-head .badge', source);
   if (!badge) return;
   const all = $$('.url-list .switch', source);
   badge.textContent = all.filter(b => b.classList.contains('on')).length + '/' + all.length;
  }
 }
 function paint(button, hidden, on) {
  button.classList.toggle('on', on);
  hidden.value = on ? '0' : '1';
  const label = (button.getAttribute('aria-label') || '').replace(/^(Ativar|Desativar)/, on ? 'Desativar' : 'Ativar');
  button.setAttribute('aria-label', label); button.title = on ? 'Desativar' : 'Ativar';
 }
 async function toggle(form) {
  const button = $('.switch', form), hidden = $('input[name=enabled]', form), kind = ($('input[name=kind]', form) || {}).value;
  if (!button || !hidden || button.dataset.busy) return;
  const wasOn = button.classList.contains('on'), body = new FormData(form);
  button.dataset.busy = '1'; paint(button, hidden, !wasOn); recount(form, kind);
  try {
   const res = await fetch(form.action, { method: 'POST', body, credentials: 'same-origin', redirect: 'manual' });
   if (!(res.type === 'opaqueredirect' || res.ok)) throw new Error('HTTP ' + res.status);
  } catch (e) {
   paint(button, hidden, wasOn); recount(form, kind);
   toast('Não foi possível salvar a alteração. Tente de novo.', 'error');
  } finally { delete button.dataset.busy; }
 }

 // --- Botões de envio mostram o andamento e não aceitam clique duplo ---
 function busy(form, submitter) {
  const b = submitter || $('button[type=submit], button:not([type])', form);
  if (!b || b.classList.contains('switch') || b.dataset.label) return;
  setTimeout(() => { b.dataset.label = b.textContent; b.textContent = 'Aguarde…'; b.disabled = true; }, 0);
 }
 addEventListener('pageshow', () => $$('button[data-label]').forEach(b => { b.textContent = b.dataset.label; delete b.dataset.label; b.disabled = false; }));

 // --- Alterações não salvas: avisa antes de sair de um formulário editado ---
 let dirty = false;
 for (const f of $$('form[action="/configuracoes"], form[action="/spiders/configuracoes"], form[action="/publicacoes/configuracoes"], form[action$="/editar"]')) {
  f.addEventListener('input', () => { dirty = true; });
  f.addEventListener('submit', () => { dirty = false; });
 }
 addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

 document.addEventListener('submit', e => {
  const f = e.target;
  if (!(f instanceof HTMLFormElement) || e.defaultPrevented) return;
  if ((f.getAttribute('action') || '') === '/toggle') { e.preventDefault(); toggle(f); return; }
  busy(f, e.submitter);
 });

 // --- Filtro nas listas longas (lojas, endereços das fontes) ---
 function filterable(container) {
  const rows = $$(':scope > .row', container);
  if (rows.length < 8) return;
  const input = document.createElement('input');
  input.type = 'search'; input.className = 'list-filter'; input.placeholder = 'Filtrar a lista…'; input.setAttribute('aria-label', 'Filtrar a lista');
  const none = document.createElement('div'); none.className = 'muted list-none'; none.textContent = 'Nada encontrado.'; none.hidden = true;
  rows[0].before(input); rows[rows.length - 1].after(none);
  input.addEventListener('input', () => {
   const q = plain(input.value.trim()); let shown = 0;
   for (const r of rows) { const hit = !q || plain(r.textContent).includes(q); r.hidden = !hit; if (hit) shown++; }
   none.hidden = shown > 0;
  });
 }
 $$('.url-list, .panel').forEach(filterable);

 // --- Datas em UTC viram horário local (ex.: "2026-12-11 01:13 UTC" -> "10/12 22:13") ---
 const two = n => String(n).padStart(2, '0');
 for (const el of $$('.muted, .sub, td')) {
  if (el.children.length || !/\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})? UTC/.test(el.textContent)) continue;
  el.textContent = el.textContent.replace(/(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::\d{2})? UTC/g, (m, y, mo, d, h, mi) => {
   const t = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi)); if (isNaN(t)) return m;
   return two(t.getDate()) + '/' + two(t.getMonth() + 1) + ' ' + two(t.getHours()) + ':' + two(t.getMinutes());
  });
 }
 for (const el of $$('.item-meta .muted')) {
  el.textContent = el.textContent.replace(/(\d{4})-(\d{2})-(\d{2})/, (m, y, mo, d) => d + '/' + mo + '/' + y);
 }

 // --- Atalho "/" foca a busca; avisos de sucesso somem sozinhos e o ?salvo=1 sai da barra de endereço ---
 addEventListener('keydown', e => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target; if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
  const field = $('form.search input') || $('.list-filter'); if (field) { e.preventDefault(); field.focus(); field.select(); }
 });
 const ok = $('.success');
 if (ok) setTimeout(() => ok.classList.add('fade'), 4000);
 if (/[?&]salvo=1/.test(location.search)) { const u = new URL(location.href); u.searchParams.delete('salvo'); history.replaceState(null, '', u); }
// --- Seleção em massa: checkboxes ligados a um formulário (atributo form) com contador e botão que só vale com itens marcados ---
 function bulkState(f) {
  const fid = f.getAttribute('id'); // f.id pode ser sombreado por campos com name="id"
  const boxes = $$('input[type=checkbox][form="' + fid + '"]'), shown = boxes.filter(b => { const r = b.closest('.row'); return !r || !r.hidden; });
  const n = boxes.filter(b => b.checked).length, all = $('input[data-select-all="' + fid + '"]'), count = $('[data-bulk-count]', f), btn = $('button', f);
  if (count) count.textContent = String(n);
  $$('button', f).forEach(b => { if (!b.dataset.label) b.disabled = n === 0; });
  if (all) { const sel = shown.filter(b => b.checked).length; all.checked = shown.length > 0 && sel === shown.length; all.indeterminate = sel > 0 && sel < shown.length; }
 }
 $$('form[data-bulk]').forEach(bulkState);
 document.addEventListener('change', e => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || t.type !== 'checkbox') return;
  const formId = t.getAttribute('form') || t.getAttribute('data-select-all');
  const f = formId && document.getElementById(formId);
  if (!f || !f.hasAttribute('data-bulk')) return;
  if (t.hasAttribute('data-select-all')) for (const b of $$('input[type=checkbox][form="' + formId + '"]')) { const r = b.closest('.row'); if (!r || !r.hidden) b.checked = t.checked; }
  bulkState(f);
 });
 document.addEventListener('input', e => {
  if (e.target instanceof Element && e.target.classList.contains('list-filter')) $$('form[data-bulk]').forEach(bulkState);
 });

 // --- Contadores ligados a interruptores: [data-count-on=id] e [data-bar=id] contam os .switch.on dentro de #id ---
 function refreshCounts() {
  $$('[data-count-on]').forEach(el => { const s = document.getElementById(el.getAttribute('data-count-on')); if (s) el.textContent = String($$('.switch.on', s).length); });
  $$('[data-bar]').forEach(el => { const s = document.getElementById(el.getAttribute('data-bar')); if (!s) return; const all = $$('.switch', s).length, on = $$('.switch.on', s).length; el.style.width = (all ? Math.round(on / all * 100) : 0) + '%'; });
 }

 // --- Busca e filtro por situação em listas (#id > .row com data-state="on|off" e data-custom) ---
 function applyFilter(id) {
  const list = document.getElementById(id); if (!list) return;
  const q = $('[data-filter-q="' + id + '"]'), st = $('[data-filter-state="' + id + '"][aria-pressed="true"]');
  const term = plain(q ? q.value.trim() : ''), mode = st ? st.getAttribute('data-value') : 'all';
  const rows = $$(':scope > .row', list); let shown = 0;
  for (const r of rows) {
   const okState = mode === 'all' || (mode === 'custom' ? r.getAttribute('data-custom') === '1' : r.getAttribute('data-state') === mode);
   const hit = okState && (!term || plain((r.textContent || '') + ' ' + (r.getAttribute('data-search') || '')).includes(term));
   r.hidden = !hit;
   if (hit) shown++; else { const c = $('input[type=checkbox]', r); if (c) c.checked = false; }   // nada escondido fica selecionado
  }
  const count = $('[data-filter-count="' + id + '"]'); if (count) count.textContent = shown === rows.length ? rows.length + ' no total' : shown + ' de ' + rows.length;
  const none = $('[data-filter-none="' + id + '"]'); if (none) none.hidden = shown > 0 || rows.length === 0;
  $$('form[data-bulk]').forEach(bulkState);
 }
 document.addEventListener('input', e => { const id = e.target instanceof Element && e.target.getAttribute('data-filter-q'); if (id) applyFilter(id); });
 document.addEventListener('keydown', e => { const t = e.target; if (e.key === 'Escape' && t instanceof HTMLInputElement && t.hasAttribute('data-filter-q') && t.value) { t.value = ''; applyFilter(t.getAttribute('data-filter-q')); } });
 document.addEventListener('click', e => {
  const b = e.target instanceof Element ? e.target.closest('[data-filter-state]') : null;
  if (!b) return;
  const id = b.getAttribute('data-filter-state');
  $$('[data-filter-state="' + id + '"]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  applyFilter(id);
 });
 $$('[data-filter-q]').forEach(i => applyFilter(i.getAttribute('data-filter-q')));

 // --- Conta as linhas de um textarea (ex.: endereços a adicionar) ---
 document.addEventListener('input', e => {
  const t = e.target;
  if (!(t instanceof HTMLTextAreaElement) || !t.hasAttribute('data-count-lines')) return;
  const out = document.getElementById(t.getAttribute('data-count-lines')); if (!out) return;
  const n = t.value.split(/\s+/).filter(Boolean).length;
  out.textContent = n ? n + (n === 1 ? ' endereço' : ' endereços') + (n > 300 ? ' (máximo 300 por vez)' : '') : '';
 });

 // Listas reordenáveis (origem da imagem da loja): as setas trocam a linha de lugar; a ordem do DOM é a ordem enviada.
 function sortState(ol) {
  const rows = $$(':scope > li', ol);
  rows.forEach((li, i) => {
   const n = $('.img-pos', li); if (n) n.textContent = String(i + 1);
   const up = $('[data-move=up]', li), down = $('[data-move=down]', li);
   if (up) up.disabled = i === 0;
   if (down) down.disabled = i === rows.length - 1;
  });
 }
 $$('[data-sortable]').forEach(sortState);
 document.addEventListener('click', e => {
  const b = e.target instanceof Element ? e.target.closest('[data-move]') : null;
  if (!b) return;
  const li = b.closest('li'), ol = li && li.parentElement;
  if (!li || !ol || !ol.hasAttribute('data-sortable')) return;
  if (b.getAttribute('data-move') === 'up' && li.previousElementSibling) ol.insertBefore(li, li.previousElementSibling);
  else if (b.getAttribute('data-move') === 'down' && li.nextElementSibling) ol.insertBefore(li.nextElementSibling, li);
  sortState(ol);
 });

 // --- Categorias e lojas da vitrine: prévia da identidade (a mesma derivação de cores do site: fundo 8%, borda 22%, texto com contraste 4,5:1) ---
 const catForm = $('form.cat-form[data-preview]');
 if (catForm) {
  const card = $('[data-preview-card]'), color = $('input[name=color]', catForm), picker = $('[data-color-picker]', catForm);
  const emoji = $('input[name=emoji]', catForm), tagline = $('input[name=tagline]', catForm), name = $('input[name=name]', catForm), count = $('[data-count]', catForm), derived = $('[data-derived]', catForm);
  const HEX = /^#[0-9a-fA-F]{6}$/, DEFAULT = '#7732E3';
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const paint = () => {
   const value = HEX.test(color.value.trim()) ? color.value.trim() : DEFAULT, base = rgb(value), tint = mix(base, [255, 255, 255], 0.92);
   let ink = base;
   for (let i = 0; i < 20 && ratio(ink, tint) < 4.5; i++) ink = mix(ink, [0, 0, 0], 0.06);
   const set = (k, v) => card.style.setProperty(k, v);
   set('--cat-color', value); set('--cat-tint', hex(tint)); set('--cat-border', hex(mix(base, [255, 255, 255], 0.78))); set('--cat-ink', hex(ink));
   if (derived) derived.innerHTML = '<i style="background:' + hex(tint) + '"></i>fundo <i style="background:' + hex(mix(base, [255, 255, 255], 0.78)) + '"></i>borda <i style="background:' + hex(ink) + '"></i>texto · contraste ' + ratio(ink, tint).toFixed(1).replace('.', ',') + ':1 ✓';
   $$('[data-pv-emoji]', card).forEach(el => { el.textContent = emoji ? emoji.value.trim() : ''; });
   $$('[data-pv-tagline]', card).forEach(el => { el.textContent = tagline.value.trim(); });
   $$('[data-pv-name]', card).forEach(el => { el.textContent = name.value.trim() || 'Nome da categoria'; });
   const title = $('[data-pv-title]', card); if (title) title.textContent = 'Ofertas de ' + (name.value.trim() || '…');
   if (count) count.textContent = tagline.value.length + '/80';
  };
  catForm.addEventListener('input', e => { if (e.target === picker) color.value = picker.value.toUpperCase(); else if (e.target === color && HEX.test(color.value.trim())) picker.value = color.value.trim(); paint(); });
  catForm.addEventListener('click', e => { const sw = e.target.closest && e.target.closest('[data-swatch]'); if (!sw) return; color.value = sw.getAttribute('data-swatch'); picker.value = color.value; paint(); });
  paint();
 }

// --- Imagens de produtos enviados pela extensão ficam ocultas por padrão (a fila carrega até 100 prints; o botão busca
// e mostra só quando clicado, e na próxima vez só esconde/mostra de novo, sem refazer a requisição) ---
 document.addEventListener('click', e => {
  const b = e.target instanceof Element ? e.target.closest('.ext-thumb-toggle') : null;
  if (!b) return;
  let img = b.nextElementSibling;
  if (!(img instanceof HTMLImageElement)) {
   img = document.createElement('img');
   img.className = 'ext-thumb'; img.alt = 'Print da página enviada'; img.src = b.getAttribute('data-thumb-src'); img.hidden = true;
   b.after(img);
  }
  img.hidden = !img.hidden;
  b.setAttribute('aria-expanded', String(!img.hidden));
  b.textContent = img.hidden ? '🖼️ Ver imagem' : '🖼️ Ocultar imagem';
 });

 document.addEventListener('submit', e => {
  const f = e.target, sub = e.submitter, msg = (sub && sub.getAttribute('data-confirm-msg')) || (f && f.getAttribute && f.getAttribute('data-confirm-msg'));
  if (!msg) return;
  const n = f.getAttribute('id') ? $$('input[type=checkbox][form="' + f.getAttribute('id') + '"]:checked').length : 0;
  if (!window.confirm(msg.replace('{n}', String(n)))) e.preventDefault();
}, true);
})();`;
