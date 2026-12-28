// JavaScript das telas de "Especiais", servido em /especiais.js (o CSP do backoffice só aceita script do próprio domínio).
// Tudo aqui é melhoria: sem JS a tela funciona por formulários (o campo "promocao" aceita o endereço /promocao/<slug>,
// e os botões de salvar ficam sempre ativos).
export const specialsEditorScript = String.raw`(() => {
 'use strict';
 const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const $ = (sel, root = document) => root.querySelector(sel);
 const all = (sel, root = document) => Array.from(root.querySelectorAll(sel));

 // --- Confirmação de exclusões (sem JS, o formulário envia direto) ---
 document.addEventListener('submit', event => {
  const form = event.target;
  if (form instanceof HTMLFormElement && form.dataset.confirm && !confirm(form.dataset.confirm)) event.preventDefault();
 });

 // --- Avisos de sucesso somem sozinhos ---
 for (const alerta of all('[data-autohide]')) {
  setTimeout(() => { alerta.style.transition = 'opacity .4s'; alerta.style.opacity = '0'; setTimeout(() => alerta.remove(), 450); }, 6000);
 }

 // --- Salvar só fica ativo quando algo muda (menos ruído em listas longas) ---
 for (const form of all('[data-dirty-form]')) {
  const save = $('[data-dirty-save]', form);
  if (!save) continue;
  save.disabled = true;
  form.addEventListener('input', () => { save.disabled = false; });
 }

 // --- Alterações não salvas da página (o formulário #pagina recebe campos das duas colunas) ---
 const pageForm = $('[data-page-form]');
 if (pageForm) {
  const flag = $('[data-dirty-flag]');
  let dirty = false;
  const fields = () => all('[form="pagina"]');
  const markDirty = () => { if (dirty) return; dirty = true; if (flag) flag.classList.add('on'); };
  for (const field of fields()) field.addEventListener('input', markDirty);
  for (const field of fields()) field.addEventListener('change', markDirty);
  pageForm.addEventListener('submit', () => { dirty = false; });
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });

  // Título vivo na barra fixa e sugestão de endereço enquanto o slug ainda é o provisório.
  const title = $('[data-title-field]'), slug = $('[data-slug-field]'), barTitle = $('[data-page-title]');
  if (title) {
   let slugTouched = Boolean(slug && slug.value && !/^novo-especial(-\d+)?$/.test(slug.value));
   if (slug) slug.addEventListener('input', () => { slugTouched = true; });
   title.addEventListener('input', () => {
    if (barTitle) barTitle.textContent = title.value.trim() || 'Novo especial';
    if (!slug || slugTouched) return;
    slug.value = title.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
     .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/g, '');
   });
  }
 }

 // --- Copiar link (endereço público ou da prévia) ---
 for (const button of all('[data-copy]')) {
  button.addEventListener('click', async () => {
   const value = button.parentElement && button.parentElement.querySelector('[data-copy-value]');
   if (!value) return;
   try { await navigator.clipboard.writeText(value.dataset.copyValue || value.textContent.trim()); } catch { return; }
   const original = button.innerHTML;
   button.textContent = '✓';
   setTimeout(() => { button.innerHTML = original; }, 1200);
  });
 }

 // --- Filtros da listagem (sem JS a listagem aparece inteira) ---
 const filters = $('[data-filters]');
 if (filters) {
  filters.hidden = false;
  const cards = all('[data-page-card]');
  const empty = $('[data-no-results]');
  const count = $('[data-filter-count]');
  const search = $('[data-filter-text]', filters);
  let status = 'all';
  const apply = () => {
   const term = (search ? search.value : '').trim().toLowerCase();
   let shown = 0;
   for (const card of cards) {
    const ok = (status === 'all' || card.dataset.status === status) && (!term || (card.dataset.text || '').includes(term));
    card.hidden = !ok;
    if (ok) shown++;
   }
   if (empty) empty.hidden = shown > 0;
   if (count) count.textContent = shown === cards.length ? '' : shown + ' de ' + cards.length;
  };
  if (search) search.addEventListener('input', apply);
  for (const chip of all('[data-filter-status]', filters)) {
   chip.addEventListener('click', () => {
    status = chip.dataset.filterStatus;
    for (const other of all('[data-filter-status]', filters)) other.setAttribute('aria-pressed', String(other === chip));
    apply();
   });
  }
 }

 // --- Seleção de várias publicações para um grupo ---
 const picker = $('[data-picker]');
 if (picker && typeof picker.showModal === 'function') {
  const query = $('[data-picker-query]', picker), results = $('[data-picker-results]', picker), status = $('[data-picker-state]', picker);
  const selectedBox = $('[data-picker-selected]', picker), count = $('[data-picker-count]', picker), submit = $('[data-picker-submit]', picker);
  const idsInput = $('[data-picker-ids]', picker), groupLabel = $('[data-picker-group]', picker);
  const selected = new Map(); let existing = new Set(), timer, controller, sequence = 0, current = [];
  const redrawSelection = () => {
   const n = selected.size;
   count.textContent = n ? n + (n === 1 ? ' publicação selecionada' : ' publicações selecionadas') : 'Nenhuma publicação selecionada';
   submit.disabled = n === 0;
   idsInput.value = JSON.stringify(Array.from(selected.keys()));
   selectedBox.innerHTML = Array.from(selected.values()).map(offer => '<button type="button" class="sp-chip" data-unselect="' + esc(offer.product_id) + '" aria-label="Remover ' + esc(offer.name) + ' da seleção">' + esc(offer.name.length > 36 ? offer.name.slice(0, 36) + '…' : offer.name) + ' <span aria-hidden="true">×</span></button>').join('');
  };
  const redrawResults = () => {
   results.innerHTML = current.map((offer, index) => {
    const id = String(offer.product_id), already = existing.has(id), checked = selected.has(id);
    return '<label class="sp-result"><input type="checkbox" data-picker-result="' + index + '"' + (checked ? ' checked' : '') + (already ? ' disabled' : '') + '>' +
     (offer.picture ? '<img src="' + esc(offer.picture) + '" alt="" loading="lazy">' : '<span class="placeholder" aria-hidden="true"></span>') +
     '<span><strong>' + esc(offer.name) + '</strong><small>' + esc(offer.store || 'Loja não identificada') + (offer.price ? ' · ' + esc(offer.price) : '') + ' · ' + esc(offer.state_label || '') + (already ? ' · Já está neste grupo' : '') + '</small></span></label>';
   }).join('');
  };
  const search = async () => {
   clearTimeout(timer); if (controller) controller.abort(); const request = ++sequence, term = query.value.trim();
   current = []; redrawResults();
   if (term.length < 2) { status.textContent = 'Digite pelo menos 2 caracteres para buscar.'; return; }
   status.textContent = 'Buscando publicações…'; controller = new AbortController();
   try {
    const response = await fetch('/especiais/' + encodeURIComponent(picker.dataset.page) + '/buscar?q=' + encodeURIComponent(term), {credentials:'same-origin',headers:{Accept:'application/json'},signal:controller.signal});
    if (!response.ok) throw new Error('Não foi possível buscar agora. Tente novamente.');
    const data = await response.json(); if (request !== sequence) return;
    current = Array.isArray(data.results) ? data.results : [];
    status.textContent = current.length ? current.length + (current.length === 1 ? ' publicação encontrada' : ' publicações encontradas') : 'Nenhuma publicação encontrada. Tente outro termo ou cole o link da oferta.';
    redrawResults();
   } catch (error) { if (error.name !== 'AbortError' && request === sequence) status.textContent = error.message || 'Não foi possível buscar agora.'; }
  };
  for (const button of all('[data-open-picker]')) {
   const actions = button.closest('[data-picker-actions]'); if (actions) actions.hidden = false;
   button.addEventListener('click', () => {
    selected.clear(); current = []; sequence++; if (controller) controller.abort();
    try { existing = new Set(JSON.parse(button.dataset.existing || '[]').map(String)); } catch { existing = new Set(); }
    picker.dataset.page = button.dataset.page;
    $('[data-picker-component]', picker).value = button.dataset.component;
    $('[data-picker-group-id]', picker).value = button.dataset.group;
    groupLabel.textContent = button.dataset.groupName;
    query.value = ''; status.textContent = 'Digite pelo menos 2 caracteres para buscar.';
    redrawSelection(); redrawResults(); picker.showModal(); query.focus();
   });
  }
  for (const button of all('[data-picker-close]', picker)) button.addEventListener('click', () => picker.close());
  picker.addEventListener('close', () => { clearTimeout(timer); sequence++; if (controller) controller.abort(); });
  query.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 350); });
  query.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
  $('[data-picker-search]', picker).addEventListener('click', search);
  results.addEventListener('change', event => {
   const input = event.target.closest('[data-picker-result]'); if (!input) return;
   const offer = current[Number(input.dataset.pickerResult)]; if (!offer) return;
   const id = String(offer.product_id);
   if (input.checked && selected.size >= 50) { input.checked = false; status.textContent = 'Selecione no máximo 50 publicações por vez.'; return; }
   if (input.checked) selected.set(id, offer); else selected.delete(id);
   redrawSelection();
  });
  selectedBox.addEventListener('click', event => {
   const button = event.target.closest('[data-unselect]'); if (!button) return;
   selected.delete(button.dataset.unselect); redrawSelection(); redrawResults();
  });
  $('[data-picker-form]', picker).addEventListener('submit', event => { if (!selected.size) event.preventDefault(); });
 }

 // --- Busca de publicação: nome ou endereço /promocao/<slug> ---
 for (const box of all('[data-search]')) {
  const input = $('[data-search-input]', box);
  const hidden = $('[data-search-id]', box);
  const results = $('[data-search-results]', box);
  const button = $('[data-search-go]', box);
  const nameField = $('[data-search-name]', box);
  if (!input || !hidden || !results) continue;
  if (button) button.hidden = false;
  let timer, last = '', busy = false;

  const show = html => { results.innerHTML = html; results.hidden = !html; };
  const choose = offer => {
   hidden.value = offer.product_id;
   input.value = '/promocao/' + offer.slug;
   if (nameField && !nameField.value.trim()) nameField.value = offer.name.slice(0, 120);
   show('<p><strong>' + esc(offer.name) + '</strong><br>' + esc(offer.store || 'Loja não identificada') + (offer.price ? ' · ' + esc(offer.price) : '') + ' · ' + esc(offer.state_label) + '</p>');
   setTimeout(() => show(''), 2500);
  };

  const search = async () => {
   const query = input.value.trim();
   if (query.length < 2) { show(''); return; }
   if (busy) return;
   busy = true; last = query;
   show('<p>Buscando…</p>');
   try {
    const response = await fetch('/especiais/' + encodeURIComponent(box.dataset.search) + '/buscar?q=' + encodeURIComponent(query), { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('Não foi possível buscar agora.');
    const data = await response.json();
    if (input.value.trim() !== last) return;
    if (!data.results || !data.results.length) { show('<p>Nenhuma publicação encontrada. Você também pode colar o endereço /promocao/&lt;slug&gt;.</p>'); return; }
    show(data.results.map((offer, index) =>
     '<button type="button" class="sp-pick" data-pick="' + index + '">' + (offer.picture ? '<img src="' + esc(offer.picture) + '" alt="" loading="lazy">' : '') +
     '<span><strong>' + esc(offer.name) + '</strong><br><small>' + esc(offer.store || 'Loja não identificada') + (offer.price ? ' · ' + esc(offer.price) : '') + ' · ' + esc(offer.state_label) + '</small></span></button>').join(''));
    for (const pick of all('[data-pick]', results)) pick.addEventListener('click', () => choose(data.results[Number(pick.dataset.pick)]));
   } catch (error) {
    show('<p>' + esc(error.message || 'Não foi possível buscar agora.') + '</p>');
   } finally { busy = false; }
  };

  input.addEventListener('input', () => { hidden.value = ''; clearTimeout(timer); timer = setTimeout(search, 350); });
  input.addEventListener('keydown', event => { if (event.key === 'Enter' && results.querySelector('[data-pick]')) { event.preventDefault(); clearTimeout(timer); search(); } });
  input.addEventListener('blur', () => setTimeout(() => { if (!results.contains(document.activeElement)) show(''); }, 150));
  if (button) button.addEventListener('click', () => { clearTimeout(timer); search(); });
 }
})();`;
