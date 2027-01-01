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

 // --- Componente dinâmico: etiquetas, categoria, sugestão de quantidade e prévia ---
 for (const form of all('[data-dynamic]')) {
  const value = $('[data-tag-value]', form), chips = $('[data-tag-chips]', form), input = $('[data-tag-input]', form), results = $('[data-tag-results]', form);
  const limit = $('[data-limit]', form), preview = $('[data-dynamic-results]', form), button = $('[data-dynamic-preview]', form);
  const tags = () => value.value.split(/[,\s]+/).map(t => t.trim().toLowerCase()).filter(Boolean);
  const MAX = 5;

  // O campo de texto continua sendo a verdade (funciona sem JS); as etiquetas são a leitura dele.
  const draw = () => {
    if (!chips) return;
    chips.innerHTML = tags().map(tag => '<span class="sp-chip" data-tag="' + tag + '">' + tag + '<button type="button" class="sp-x" data-tag-remove aria-label="Remover a tag ' + tag + '">×</button></span>').join('');
  };
  const write = list => { value.value = list.join(', '); value.dispatchEvent(new Event('input', { bubbles: true })); draw(); };
  if (chips) chips.addEventListener('click', event => {
    const remove = event.target.closest('[data-tag-remove]');
    if (!remove) return;
    write(tags().filter(tag => tag !== remove.parentElement.dataset.tag));
  });
  value.addEventListener('input', draw);
  draw();

  if (input && results) {
    let timer;
    const close = () => { results.hidden = true; results.innerHTML = ''; };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) return close();
      timer = setTimeout(async () => {
        try {
          const response = await fetch('/especiais/' + button.dataset.page + '/buscar?tipo=tag&q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } });
          const data = await response.json();
          results.innerHTML = (data.results || []).map(tag => '<button type="button" data-pick="' + tag.slug + '">' + tag.name + ' <small>' + tag.slug + ' · ' + tag.total_products + '</small></button>').join('') || '<p>Nenhuma tag com esse nome.</p>';
          results.hidden = false;
        } catch { close(); }
      }, 250);
    });
    results.addEventListener('click', event => {
      const pick = event.target.closest('[data-pick]');
      if (!pick) return;
      const list = tags();
      if (list.length >= MAX) { close(); return; }
      if (!list.includes(pick.dataset.pick)) write([...list, pick.dataset.pick]);
      input.value = ''; close();
    });
    input.addEventListener('blur', () => setTimeout(close, 180));
  }

  const categories = $('[data-category-list]', form), categoryInput = $('[data-category-input]', form);
  if (categories && categoryInput) {
    let loaded = false;
    categoryInput.addEventListener('focus', async () => {
      if (loaded) return;
      loaded = true;
      try {
        const response = await fetch('/especiais/' + button.dataset.page + '/buscar?tipo=categoria&q=', { headers: { Accept: 'application/json' } });
        const data = await response.json();
        categories.innerHTML = (data.results || []).map(c => '<option value="' + c.slug + '">' + c.name + '</option>').join('');
      } catch { loaded = false; }
    });
  }

  // Trocar a diagramação sugere a quantidade dela, sem mexer num número escolhido à mão.
  let touched = false;
  if (limit) limit.addEventListener('input', () => { touched = true; });
  for (const option of all('[data-suggest-limit]', form)) {
    option.addEventListener('change', () => {
      if (!limit || touched) return;
      limit.value = option.dataset.suggestLimit;
    });
  }

  if (button && preview) button.addEventListener('click', async () => {
    const data = new FormData(form), query = new URLSearchParams({ tipo: 'dinamica' });
    for (const key of ['title', 'term', 'tags', 'tags_mode', 'category', 'sort', 'limit', 'layout']) {
      const field = data.get(key);
      if (field) query.set(key, String(field));
    }
    button.disabled = true;
    preview.hidden = false;
    preview.innerHTML = '<p>Buscando…</p>';
    try {
      const response = await fetch('/especiais/' + button.dataset.page + '/buscar?' + query, { headers: { Accept: 'application/json' } });
      const result = await response.json();
      if (result.error) preview.innerHTML = '<p>' + result.error + '</p>';
      else if (!result.results.length) preview.innerHTML = '<p><strong>Nenhuma oferta atende a este filtro agora.</strong> Dá para salvar mesmo assim: o componente some do site enquanto estiver vazio.</p>';
      else preview.innerHTML = '<p><strong>' + result.results.length + ' ofertas entrariam agora</strong> · ' + result.filter + '</p>' + (result.warning ? '<p>' + result.warning + '</p>' : '') + '<ul>' + result.results.map(offer =>
        '<li>' + (offer.picture ? '<img src="' + offer.picture + '" alt="" loading="lazy">' : '<span class="sp-thumb"></span>') +
        '<span><strong>' + offer.name + '</strong><small>' + (offer.store || 'Sem loja') + ' · ' + offer.price + '</small></span></li>').join('') + '</ul>';
    } catch {
      preview.innerHTML = '<p>Não foi possível buscar a prévia agora.</p>';
    }
    button.disabled = false;
  });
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

 // --- Card da página Especiais: prévia viva e imagem já no tamanho certo ---
 const cardCover = $('[data-card-cover]'), preview = $('[data-card-preview]');
 if (cardCover) {
  const nameField = $('[data-card-title]'), noteField = $('[data-card-note-field]'), titleField = $('[data-title-field]');
  const colorField = document.querySelector('[form="pagina"][name="background_color"]');
  const previewName = $('[data-card-name]'), previewNote = $('[data-card-note]');
  const drawCard = () => {
   const name = (nameField && nameField.value.trim()) || (titleField && titleField.value.trim()) || 'Sem título';
   if (previewName) previewName.textContent = name;
   const letter = $('[data-card-letter]', cardCover);
   if (letter) letter.textContent = (name.charAt(0) || '?').toUpperCase();
   if (previewNote) {
    const note = noteField ? noteField.value.trim() : '';
    previewNote.textContent = note;
    previewNote.hidden = !note;
   }
   if (preview && colorField && /^#[0-9a-fA-F]{6}$/.test(colorField.value.trim())) preview.style.background = colorField.value.trim();
  };
  for (const field of [nameField, noteField, titleField, colorField]) if (field) field.addEventListener('input', drawCard);
  drawCard();

  // Foto ocupa a lateral do card; ilustração fica solta no canto. A escolha muda a prévia na hora
  // e marca que foi a pessoa quem decidiu — sem isso o servidor segue a transparência do arquivo.
  const touched = $('[data-card-kind-touched]');
  const kindOf = () => { const on = all('[data-card-kind]').find(input => input.checked); return on ? on.value : 'ilustracao'; };
  const showKind = () => { if (preview) preview.dataset.kind = kindOf(); };
  for (const input of all('[data-card-kind]')) input.addEventListener('change', () => { if (touched) touched.value = '1'; showKind(); });
  // Detectada aqui, a escolha vale como se fosse da pessoa: ela vê o resultado na prévia e na
  // mensagem, e pode trocar antes de salvar. Sem JS, quem decide é a detecção do servidor.
  const pickKind = kind => {
   const input = all('[data-card-kind]').find(entry => entry.value === kind);
   if (!input) return;
   input.checked = true;
   if (touched) touched.value = '1';
   showKind();
  };

  // A imagem do card sobe pronta: 480×480 em WebP, até 40 KB. Reduzir aqui evita recusar o envio da
  // pessoa por causa do tamanho — o servidor continua conferindo tudo de novo.
  const file = $('[data-card-file]'), message = $('[data-card-message]');
  const showImage = src => {
   let image = $('[data-card-image]', cardCover);
   if (!image) {
    image = document.createElement('img');
    image.setAttribute('data-card-image', '');
    image.alt = '';
    cardCover.innerHTML = '';
    cardCover.appendChild(image);
   }
   image.src = src;
  };
  const remove = $('[data-card-remove]');
  if (remove) remove.addEventListener('change', () => { cardCover.style.opacity = remove.checked ? '.4' : ''; });
  if (file && typeof createImageBitmap === 'function' && typeof DataTransfer === 'function') {
   const SIDE = 480, MAX = 40 * 1024, hint = message ? message.textContent : '';
   const say = text => { if (message) message.textContent = text; };
   file.addEventListener('change', async () => {
    const chosen = file.files && file.files[0];
    if (!chosen) { say(hint); return; }
    say('Preparando a imagem…');
    try {
     const bitmap = await createImageBitmap(chosen);
     const canvas = document.createElement('canvas');
     canvas.width = SIDE; canvas.height = SIDE;
     const context = canvas.getContext('2d');
     // Recorte central no quadrado, sem pintar fundo: PNG e WebP transparentes seguem transparentes.
     const side = Math.min(bitmap.width, bitmap.height);
     context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIDE, SIDE);
     if (bitmap.close) bitmap.close();
     let blob = null;
     for (const quality of [0.92, 0.85, 0.75, 0.65, 0.55, 0.45]) {
      const pending = Promise.withResolvers();
      canvas.toBlob(pending.resolve, 'image/webp', quality);
      blob = await pending.promise;
      if (!blob || blob.size <= MAX) break;
     }
     if (!blob) throw new Error('sem conversão');
     if (blob.size > MAX) { say('Esta imagem não cabe em 40 KB mesmo reduzida. Tente uma com menos detalhes.'); file.value = ''; return; }
     // Um pixel transparente em qualquer canto do recorte já denuncia a arte recortada; sem nenhum,
     // é foto e vale a lateral inteira. O servidor refaz a conta pelo cabeçalho do arquivo.
     const pixels = context.getImageData(0, 0, SIDE, SIDE).data;
     let clear = false;
     for (let i = 3; i < pixels.length && !clear; i += 4 * 97) clear = pixels[i] < 250;
     pickKind(clear ? 'ilustracao' : 'foto');
     // Navegador sem WebP no canvas devolve PNG: o nome segue o que saiu de verdade.
     const webp = blob.type === 'image/webp';
     const base = chosen.name.replace(/\.[^.]+$/, '') || 'card';
     const transfer = new DataTransfer();
     transfer.items.add(new File([blob], base + (webp ? '.webp' : '.png'), { type: blob.type }));
     file.files = transfer.files;
     showImage(URL.createObjectURL(blob));
     say('Pronta: ' + SIDE + '×' + SIDE + ' ' + (webp ? 'WebP' : 'PNG') + ', ' + Math.max(1, Math.round(blob.size / 1024)) + ' KB, como ' + (clear ? 'ilustração' : 'foto') + '. Salve a página para enviar.');
    } catch (error) {
     say('Não foi possível preparar esta imagem aqui. Envie um WebP ou PNG de ' + SIDE + '×' + SIDE + '.');
    }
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
     '<span><strong>' + esc(offer.name) + '</strong><small>' + esc(offer.store || 'Loja não identificada') + (offer.price ? ' · ' + esc(offer.price) : '') + ' · ' + esc(offer.state_label || '') + (already ? ' · Já foi adicionada' : '') + '</small></span></label>';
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

 // --- Arrastar itens entre grupos (sem JS, as setas continuam movendo dentro do grupo) ---
 const dropForms = all('[data-drop-form]');
 // Cada componente tem o seu formulário de soltar, com a ação do seu tipo.
 const dropFormOf = list => { const box = list.closest('.sp-component'); return (box && $('[data-drop-form]', box)) || dropForms[0]; };
 if (dropForms.length && 'draggable' in document.createElement('li')) {
  document.body.classList.add('sp-dragging'); // só então as alças aparecem
  const lists = () => all('[data-drop-group]');
  const marker = document.createElement('li');
  marker.className = 'sp-drop-line';
  let dragged = null;

  const clearMarker = () => { marker.remove(); for (const list of lists()) list.classList.remove('over'); };

  // Posição onde o item cairia: antes do primeiro item cuja metade de cima já passou do ponteiro.
  const itemsOf = list => all('[data-item]', list).filter(li => li !== dragged);
  const positionIn = (list, y) => {
   const items = itemsOf(list);
   for (let index = 0; index < items.length; index++) {
    const box = items[index].getBoundingClientRect();
    if (y < box.top + box.height / 2) return { index: index, before: items[index] };
   }
   return { index: items.length, before: null };
  };

  for (const handle of all('[data-drag-handle]')) {
   const item = handle.closest('[data-item]');
   if (!item) continue;
   // O item só fica arrastável enquanto o ponteiro está na alça: assim os campos de texto da linha
   // continuam selecionáveis normalmente.
   handle.addEventListener('pointerdown', () => { item.draggable = true; });
   handle.addEventListener('pointerup', () => { item.draggable = false; });
   item.addEventListener('dragstart', event => {
    dragged = item;
    item.classList.add('dragging');
    if (event.dataTransfer) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.dataset.item); }
   });
   item.addEventListener('dragend', () => {
    item.draggable = false;
    item.classList.remove('dragging');
    dragged = null;
    clearMarker();
   });
  }

  for (const list of lists()) {
   list.addEventListener('dragover', event => {
    if (!dragged) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    list.classList.add('over');
    const spot = positionIn(list, event.clientY);
    if (spot.before) list.insertBefore(marker, spot.before); else list.appendChild(marker);
   });
   list.addEventListener('dragleave', event => {
    if (event.relatedTarget && list.contains(event.relatedTarget)) return;
    list.classList.remove('over');
   });
   list.addEventListener('drop', event => {
    if (!dragged) return;
    event.preventDefault();
    const item = dragged, from = item.dataset.group, to = list.dataset.dropGroup;
    const spot = positionIn(list, event.clientY);
    clearMarker();
    item.classList.remove('dragging');
    dragged = null;
    // Soltar no mesmo lugar não vale uma gravação: a posição é contada sem o próprio item, que é
    // exatamente como o servidor insere (tira de onde estava e põe na posição pedida).
    const current = all('[data-item]', list).indexOf(item);
    if (from === to && current === spot.index) return;
    const form = dropFormOf(list);
    if (!form) return;
    // A página recarrega depois de gravar: volta para onde a pessoa estava.
    try { sessionStorage.setItem('especiais:scroll', String(window.scrollY)); } catch (error) { /* sem sessionStorage */ }
    // Cada tipo nomeia o que arrasta à sua maneira (item da lista, oferta da vitrine) e a vitrine não tem grupos.
    (form.elements.item_id || form.elements.offer_id).value = item.dataset.item;
    if (form.elements.group_id) form.elements.group_id.value = to;
    form.elements.posicao.value = String(spot.index);
    form.submit();
   });
  }

  // Recarregou depois de um arrasto: devolve a rolagem.
  try {
   const saved = sessionStorage.getItem('especiais:scroll');
   if (saved !== null) { sessionStorage.removeItem('especiais:scroll'); window.scrollTo(0, Number(saved) || 0); }
  } catch (error) { /* sem sessionStorage */ }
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
