// JavaScript do editor de páginas especiais, servido em /especiais.js (o CSP do backoffice só aceita script do próprio domínio).
// Tudo aqui é melhoria: sem JS, a tela funciona por formulários (o campo "promocao" aceita o endereço /promocao/<slug>).
export const specialsEditorScript = String.raw`(() => {
 'use strict';
 const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

 // --- Confirmação de exclusões (sem JS, o formulário envia direto) ---
 document.addEventListener('submit', event => {
  const form = event.target;
  if (form instanceof HTMLFormElement && form.dataset.confirm && !confirm(form.dataset.confirm)) event.preventDefault();
 });

 // --- Busca de publicação: nome ou endereço /promocao/<slug> ---
 for (const box of document.querySelectorAll('[data-search]')) {
  const input = box.querySelector('[data-search-input]');
  const hidden = box.querySelector('[data-search-id]');
  const results = box.querySelector('[data-search-results]');
  const button = box.querySelector('[data-search-go]');
  const nameField = box.querySelector('[data-search-name]');
  if (!input || !hidden || !results) continue;
  if (button) button.hidden = false;
  let timer, last = '', busy = false;

  const show = html => { results.innerHTML = html; results.hidden = !html; };
  const choose = offer => {
   hidden.value = offer.product_id;
   input.value = '/promocao/' + offer.slug;
   if (nameField && !nameField.value.trim()) nameField.value = offer.name.slice(0, 120);
   show('<p class="sp-offer">Publicação escolhida: <strong>' + esc(offer.name) + '</strong>' + (offer.store ? ' · ' + esc(offer.store) : '') + (offer.price ? ' · ' + esc(offer.price) : '') + ' · ' + esc(offer.state_label) + '</p>');
  };

  const search = async () => {
   const query = input.value.trim();
   if (query.length < 2) { show(''); return; }
   if (busy) return;
   busy = true; last = query;
   show('<p class="sp-offer">Buscando…</p>');
   try {
    const response = await fetch('/especiais/' + encodeURIComponent(box.dataset.search) + '/buscar?q=' + encodeURIComponent(query), { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('Não foi possível buscar agora.');
    const data = await response.json();
    if (input.value.trim() !== last) return;
    if (!data.results || !data.results.length) { show('<p class="sp-offer">Nenhuma publicação encontrada. Você também pode colar o endereço /promocao/&lt;slug&gt;.</p>'); return; }
    show(data.results.map((offer, index) =>
     '<button type="button" data-pick="' + index + '">' + (offer.picture ? '<img src="' + esc(offer.picture) + '" alt="" loading="lazy">' : '') +
     '<span><strong>' + esc(offer.name) + '</strong><br><small>' + esc(offer.store || 'Loja não identificada') + (offer.price ? ' · ' + esc(offer.price) : '') + ' · ' + esc(offer.state_label) + '</small></span></button>').join(''));
    for (const pick of results.querySelectorAll('[data-pick]')) pick.addEventListener('click', () => choose(data.results[Number(pick.dataset.pick)]));
   } catch (error) {
    show('<p class="sp-offer">' + esc(error.message || 'Não foi possível buscar agora.') + '</p>');
   } finally { busy = false; }
  };

  input.addEventListener('input', () => { hidden.value = ''; clearTimeout(timer); timer = setTimeout(search, 350); });
  input.addEventListener('keydown', event => { if (event.key === 'Enter' && results.querySelector('[data-pick]')) { event.preventDefault(); clearTimeout(timer); search(); } });
  if (button) button.addEventListener('click', () => { clearTimeout(timer); search(); });
 }
})();`;
