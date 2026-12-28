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
