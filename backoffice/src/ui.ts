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
  if (btn && !btn.dataset.label) btn.disabled = n === 0;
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

 document.addEventListener('submit', e => {
  const f = e.target, msg = f && f.getAttribute && f.getAttribute('data-confirm-msg');
  if (!msg) return;
  const n = f.getAttribute('id') ? $$('input[type=checkbox][form="' + f.getAttribute('id') + '"]:checked').length : 0;
  if (!window.confirm(msg.replace('{n}', String(n)))) e.preventDefault();
}, true);
})();`;
