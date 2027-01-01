import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyShoppingList, checkSpecialMedia, isValidSlug, moveById, normalizeSlug, offerState, parsePromotionSlug,
  parseQuantity, parseShoppingList, publishProblems, homeCardWarning, serializeShoppingList, specialKeyFromUrl, specialMediaKey, specialMediaUrl, cardImageKind, cardKeyAs, detectCardImageKind,
  applyFeaturedOffers, addOffersToFeatured, parseFeaturedOffers, serializeFeaturedOffers,
  featuredLayoutWarning, FEATURED_LAYOUTS, parseDynamic, readDynamicFields, pageItemCount,
  COMPONENT_KINDS, EXPIRE_AFTER_MS, FEATURED_OFFERS_MAX, OG_HEIGHT, OG_WIDTH, STALE_AFTER_MS,
  listSection, sectionLabel, parseListRank, rankConflict, cardName, CARD_SIZE,
} from '../src/specials.ts';
import { serializeDynamicOffers, hasDynamicFilter, dynamicCostWarning } from '../src/dynamic-offers.ts';

const png = (w, h, extra = 0) => { const b = new Uint8Array(33 + extra); b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]); new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h); return b; };
const jpeg = (w, h) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0, 0]);
const list = (groups, note = '') => ({ note, groups });
const apply = (config, action, values) => { const result = applyShoppingList(config, action, values); assert.ok(result && 'config' in result, `esperava sucesso, veio ${JSON.stringify(result)}`); return result.config; };

test('slug: normaliza acentos e pontuação, e só aceita o formato do site', () => {
  assert.equal(normalizeSlug(' Volta às Aulas 2027! '), 'volta-as-aulas-2027');
  assert.equal(normalizeSlug('Café & Pão'), 'cafe-pao');
  assert.equal(normalizeSlug('---'), '');
  assert.equal(normalizeSlug('a'.repeat(200)).length, 80);
  assert.ok(!normalizeSlug('x'.repeat(79) + ' y').endsWith('-'));
  assert.equal(isValidSlug('volta-as-aulas'), true);
  assert.equal(isValidSlug('Volta-As-Aulas'), false);
  assert.equal(isValidSlug('volta--aulas'), false);
  assert.equal(isValidSlug('-volta'), false);
  assert.equal(isValidSlug(''), false);
});

test('oferta expirada: prazo vencido, status gravado ou 28 dias sem conferência', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const ago = ms => new Date(now.getTime() - ms).toISOString();
  assert.equal(offerState({ last_checked_at: ago(60 * 60 * 1000) }, now), 'active');
  assert.equal(offerState({ last_checked_at: ago(STALE_AFTER_MS + 1000) }, now), 'stale');
  assert.equal(offerState({ last_checked_at: ago(EXPIRE_AFTER_MS + 1000) }, now), 'expired');
  assert.equal(offerState({ last_checked_at: ago(1000), expired_at: ago(1) }, now), 'expired');
  assert.equal(offerState({ last_checked_at: ago(1000), offer_status: 'expired' }, now), 'expired');
  // Prazo no futuro não expira; sem data de conferência não dá para afirmar que está ativa.
  assert.equal(offerState({ last_checked_at: ago(1000), expired_at: '2027-01-30T00:00:00Z' }, now), 'active');
  assert.equal(offerState({ last_checked_at: null }, now), 'stale');
  // Formato legado do banco (espaço no lugar do T e microssegundos).
  assert.equal(offerState({ last_checked_at: '2026-12-28 09:00:00.123456-00:00' }, now), 'active');
  assert.equal(offerState({ last_checked_at: 'qualquer coisa' }, now), 'stale');
});

test('publicar exige título, endereço, descrição e ao menos 1 item', () => {
  assert.deepEqual(publishProblems({ title: 'Volta às aulas', slug: 'volta-as-aulas', description: 'Tudo da lista', items: 3 }), []);
  assert.equal(publishProblems({ title: '  ', slug: 'volta', description: 'x', items: 1 }).length, 1);
  assert.equal(publishProblems({ title: 'T', slug: 'Volta Aulas', description: 'x', items: 1 }).length, 1);
  assert.equal(publishProblems({ title: 'T', slug: 'volta', description: null, items: 1 }).length, 1);
  assert.match(publishProblems({ title: 'T', slug: 'volta', description: 'x', items: 0 }).join(' '), /ao menos 1 item/i);
  assert.equal(publishProblems({ title: '', slug: '', description: '', items: 0 }).length, 4);
});

test('card incompleto na home avisa o que falta, sem impedir a publicação', () => {
  const completo = { listed: 1, list_section: 'school', card_title: 'Colégio Santo Agostinho', card_image_url: '/midia/especiais/a.webp' };
  assert.equal(homeCardWarning(completo), '');
  // Fora da listagem não existe card para avisar.
  assert.equal(homeCardWarning({ ...completo, listed: 0, list_section: null, card_title: null, card_image_url: null }), '');

  assert.match(homeCardWarning({ ...completo, card_title: '   ' }), /sem o nome curto\./);
  assert.match(homeCardWarning({ ...completo, list_section: null }), /sem a seção\./);
  assert.match(homeCardWarning({ ...completo, list_section: 'escola' }), /sem a seção\./);
  assert.match(homeCardWarning({ ...completo, card_image_url: '' }), /sem a imagem do card\./);
  assert.match(homeCardWarning({ listed: 1, list_section: null, card_title: null, card_image_url: null }), /sem o nome curto, a seção e a imagem do card\./);
});

test('endereço da publicação: slug puro, caminho e URL completa', () => {
  assert.equal(parsePromotionSlug('papel-sulfite-a4'), 'papel-sulfite-a4');
  assert.equal(parsePromotionSlug('/promocao/papel-sulfite-a4'), 'papel-sulfite-a4');
  assert.equal(parsePromotionSlug('https://descontobom.com/promocao/papel-sulfite-a4'), 'papel-sulfite-a4');
  assert.equal(parsePromotionSlug('https://descontobom.com/promocao/papel-sulfite-a4?utm=x#topo'), 'papel-sulfite-a4');
  assert.equal(parsePromotionSlug('  https://www.descontobom.com/promocao/papel/  '), 'papel');
  assert.equal(parsePromotionSlug('https://descontobom.com/tags/papel'), null);
  assert.equal(parsePromotionSlug('categoria/papel'), null);
  assert.equal(parsePromotionSlug(''), null);
  assert.equal(parsePromotionSlug('papel sulfite'), null);
});

test('config inválida vira config vazia, sem exceção, e descarta lixo', () => {
  assert.deepEqual(parseShoppingList('{isto não é json'), { note: '', groups: [] });
  assert.deepEqual(parseShoppingList(''), { note: '', groups: [] });
  assert.deepEqual(parseShoppingList(null), { note: '', groups: [] });
  assert.deepEqual(parseShoppingList('[1,2,3]'), { note: '', groups: [] });
  assert.deepEqual(parseShoppingList('{"note":42,"groups":"nenhum"}'), { note: '', groups: [] });
  const parsed = parseShoppingList(JSON.stringify({
    note: '  De onde vem  ', groups: [
      { id: 'g_ok', name: 'Papelaria', items: [{ id: 'i_ok', name: 'Sulfite', description: 'A4', product_id: 'abc123' }, { name: 'Sem id' }, { id: 'i_x' }, 'lixo'] },
      { id: 'g ruim!', name: 'Outro', items: null },
      'lixo',
    ],
  }));
  assert.equal(parsed.note, 'De onde vem');
  assert.equal(parsed.groups.length, 2);
  assert.deepEqual(parsed.groups[0].items[0], { id: 'i_ok', name: 'Sulfite', description: 'A4', product_id: 'abc123', quantity: 1 });
  assert.equal(parsed.groups[0].items.length, 2, 'item sem nome é descartado');
  assert.match(parsed.groups[0].items[1].id, /^i_/, 'item sem id ganha um id novo');
  assert.match(parsed.groups[1].id, /^g_/, 'id fora do formato é substituído');
  assert.deepEqual(parsed.groups[1].items, []);
  // Ida e volta pela serialização preserva os ids e omite campos vazios.
  const round = parseShoppingList(serializeShoppingList(parsed));
  assert.deepEqual(round.groups.map(g => g.id), parsed.groups.map(g => g.id));
  assert.equal(JSON.parse(serializeShoppingList(parsed)).groups[0].items[1].product_id, undefined);
});

test('reordenar grupos e itens preserva todos os ids', () => {
  const config = list([
    { id: 'g_1', name: 'A', items: [{ id: 'i_1', name: 'um', description: '', product_id: null }, { id: 'i_2', name: 'dois', description: '', product_id: 'p2' }] },
    { id: 'g_2', name: 'B', items: [{ id: 'i_3', name: 'três', description: '', product_id: null }] },
  ]);
  const ids = c => [c.groups.map(g => g.id).join(','), c.groups.flatMap(g => g.items.map(i => i.id)).join(',')];

  const moved = apply(config, 'grupo-mover', { group_id: 'g_2', direcao: '-1' });
  assert.deepEqual(moved.groups.map(g => g.name), ['B', 'A']);
  assert.deepEqual(ids(moved), ['g_2,g_1', 'i_3,i_1,i_2']);

  const itemMoved = apply(config, 'item-mover', { item_id: 'i_2', direcao: '-1' });
  assert.deepEqual(itemMoved.groups[0].items.map(i => i.id), ['i_2', 'i_1']);

  const renamed = apply(config, 'grupo-renomear', { group_id: 'g_1', name: 'Papelaria' });
  assert.equal(renamed.groups[0].name, 'Papelaria');
  assert.deepEqual(ids(renamed), ids(config));

  // Trocar a publicação não perde o item: id, nome e descrição continuam.
  const relinked = apply(config, 'item-vincular', { item_id: 'i_2', product_id: 'p9' });
  assert.deepEqual(relinked.groups[0].items[1], { id: 'i_2', name: 'dois', description: '', product_id: 'p9' });
  const unlinked = apply(relinked, 'item-desvincular', { item_id: 'i_2' });
  assert.equal(unlinked.groups[0].items[1].product_id, null);

  // Movimento inválido não altera a lista.
  assert.equal(moveById(config.groups, 'g_1', -1), config.groups);
  assert.equal(moveById(config.groups, 'inexistente', 1), config.groups);
  assert.equal(apply(config, 'item-mover', { item_id: 'i_3', direcao: '1' }).groups[1].items[0].id, 'i_3');
});

test('ações da lista: criar grupo e item, com nome vindo da publicação', () => {
  const empty = COMPONENT_KINDS.shopping_list.blank();
  const withGroup = apply(empty, 'grupo-adicionar', { name: '  Cadernos  ' });
  assert.equal(withGroup.groups[0].name, 'Cadernos');
  const groupId = withGroup.groups[0].id;
  assert.match(groupId, /^g_[0-9a-z]+$/);

  const added = apply(withGroup, 'item-adicionar', { group_id: groupId, name: '', product_id: 'abc', product_name: 'Caderno 10 matérias' });
  assert.equal(added.groups[0].items[0].name, 'Caderno 10 matérias');
  assert.equal(added.groups[0].items[0].product_id, 'abc');
  assert.notEqual(added.groups[0].items[0].id, groupId);

  const noted = apply(added, 'nota', { note: 'Lista da escola' });
  assert.equal(applyShoppingList(added, 'vitrine-salvar', { title: 'T' }), null, 'ação da vitrine não é da lista de compras');
  assert.equal(noted.note, 'Lista da escola');
  assert.deepEqual(COMPONENT_KINDS.shopping_list.items(noted).map(i => i.name), ['Caderno 10 matérias']);

  assert.deepEqual(applyShoppingList(withGroup, 'item-adicionar', { group_id: groupId, name: '' }), { error: 'Informe o nome curto do item.' });
  assert.deepEqual(applyShoppingList(withGroup, 'grupo-adicionar', { name: '  ' }), { error: 'Dê um nome ao grupo (ex.: "Cadernos e papéis").' });
  assert.deepEqual(applyShoppingList(withGroup, 'item-vincular', { item_id: 'i_x', product_id: 'p' }), { error: 'Item não encontrado.' });
  assert.equal(applyShoppingList(withGroup, 'acao-de-outro-tipo', {}), null);
  // Remover grupo leva junto só os itens dele.
  const two = apply(apply(withGroup, 'grupo-adicionar', { name: 'Outro' }), 'item-adicionar', { group_id: groupId, name: 'Lápis' });
  assert.equal(apply(two, 'grupo-remover', { group_id: groupId }).groups.length, 1);
  assert.equal(apply(two, 'item-remover', { item_id: two.groups[0].items[0].id }).groups[0].items.length, 0);
});

test('quantidade: só vai para o JSON acima de 1 e sobrevive a mover, renomear e trocar a oferta', () => {
  assert.equal(parseQuantity(undefined), 1, 'item gravado antes do campo existir');
  assert.equal(parseQuantity(2), 2);
  assert.equal(parseQuantity(99), 99);
  for (const bad of [0, -1, 1.5, 100, 'texto', null, NaN, {}]) assert.equal(parseQuantity(bad), 1, `valor inválido: ${String(bad)}`);
  assert.equal(parseQuantity('3'), 3, 'veio como texto do formulário');

  // Ler um JSON antigo (sem o campo) e um com valor estranho não quebra nem perde item.
  const lido = parseShoppingList('{"groups":[{"id":"g1","name":"G","items":[{"id":"i_a","name":"A"},{"id":"i_b","name":"B","quantity":4},{"id":"i_c","name":"C","quantity":0}]}]}');
  assert.deepEqual(lido.groups[0].items.map(i => i.quantity), [1, 4, 1]);

  // Gravar só escreve quantity quando é maior que 1.
  const gravado = JSON.parse(serializeShoppingList(lido));
  assert.deepEqual(gravado.groups[0].items.map(i => i.quantity), [undefined, 4, undefined]);
  // Ida e volta pelo JSON preserva tudo.
  assert.deepEqual(parseShoppingList(serializeShoppingList(lido)), lido);

  // Mover de grupo, reordenar, renomear e trocar a publicação mantêm a quantidade.
  const config = parseShoppingList('{"groups":[{"id":"g1","name":"G1","items":[{"id":"i_a","name":"A","quantity":3}]},{"id":"g2","name":"G2","items":[]}]}');
  const quantidadeDe = (cfg, id) => cfg.groups.flatMap(g => g.items).find(i => i.id === id).quantity;
  assert.equal(quantidadeDe(apply(config, 'item-realocar', { item_id: 'i_a', group_id: 'g2', posicao: '0' }), 'i_a'), 3);
  assert.equal(quantidadeDe(apply(config, 'item-mover', { item_id: 'i_a', direcao: '1' }), 'i_a'), 3);
  assert.equal(quantidadeDe(apply(config, 'item-vincular', { item_id: 'i_a', product_id: 'p9' }), 'i_a'), 3);
  assert.equal(quantidadeDe(apply(config, 'item-desvincular', { item_id: 'i_a' }), 'i_a'), 3);
  assert.equal(quantidadeDe(apply(config, 'nota', { note: 'outra nota' }), 'i_a'), 3);
  // Salvar sem o campo mantém a quantidade; com o campo, troca.
  assert.equal(quantidadeDe(apply(config, 'item-salvar', { item_id: 'i_a', name: 'A2' }), 'i_a'), 3);
  assert.equal(quantidadeDe(apply(config, 'item-salvar', { item_id: 'i_a', name: 'A2', quantity: '5' }), 'i_a'), 5);
  assert.equal(quantidadeDe(apply(config, 'item-salvar', { item_id: 'i_a', name: 'A2', quantity: '0' }), 'i_a'), 1, 'valor inválido vira 1');

  // Item novo nasce com a quantidade pedida, ou 1.
  const comItem = apply(config, 'item-adicionar', { group_id: 'g2', name: 'Novo', quantity: '2' });
  assert.equal(comItem.groups[1].items[0].quantity, 2);
  assert.equal(apply(config, 'item-adicionar', { group_id: 'g2', name: 'Novo' }).groups[1].items[0].quantity, 1);
});

test('arrastar e soltar: item muda de grupo e de posição sem perder o id', () => {
  const config = list([
    { id: 'g1', name: 'Cadernos', items: [{ id: 'i_a', name: 'A', description: 'desc A', product_id: 'p1' }, { id: 'i_b', name: 'B', description: '', product_id: null }] },
    { id: 'g2', name: 'Escrita', items: [{ id: 'i_c', name: 'C', description: '', product_id: 'p3' }] },
  ]);
  const ids = cfg => cfg.groups.map(group => [group.id, group.items.map(item => item.id)]);

  // Para outro grupo, no começo: o item vai inteiro (id, descrição e publicação).
  const movido = apply(config, 'item-realocar', { item_id: 'i_a', group_id: 'g2', posicao: '0' });
  assert.deepEqual(ids(movido), [['g1', ['i_b']], ['g2', ['i_a', 'i_c']]]);
  assert.deepEqual(movido.groups[1].items[0], { id: 'i_a', name: 'A', description: 'desc A', product_id: 'p1' });

  // Para o fim do outro grupo.
  assert.deepEqual(ids(apply(config, 'item-realocar', { item_id: 'i_a', group_id: 'g2', posicao: '1' })), [['g1', ['i_b']], ['g2', ['i_c', 'i_a']]]);
  // Posição maior que o grupo (ou ausente) cai no fim, sem erro.
  assert.deepEqual(ids(apply(config, 'item-realocar', { item_id: 'i_a', group_id: 'g2', posicao: '99' })), [['g1', ['i_b']], ['g2', ['i_c', 'i_a']]]);
  assert.deepEqual(ids(apply(config, 'item-realocar', { item_id: 'i_a', group_id: 'g2' })), [['g1', ['i_b']], ['g2', ['i_c', 'i_a']]]);
  assert.deepEqual(ids(apply(config, 'item-realocar', { item_id: 'i_a', group_id: 'g2', posicao: '-5' })), [['g1', ['i_b']], ['g2', ['i_a', 'i_c']]]);

  // Dentro do mesmo grupo é reordenação: a posição é contada já sem o próprio item.
  assert.deepEqual(ids(apply(config, 'item-realocar', { item_id: 'i_a', group_id: 'g1', posicao: '1' })), [['g1', ['i_b', 'i_a']], ['g2', ['i_c']]]);
  assert.deepEqual(ids(apply(config, 'item-realocar', { item_id: 'i_a', group_id: 'g1', posicao: '0' })), [['g1', ['i_a', 'i_b']], ['g2', ['i_c']]]);

  // Grupo vazio recebe o item.
  const comVazio = list([...config.groups, { id: 'g3', name: 'Vazio', items: [] }]);
  assert.deepEqual(ids(apply(comVazio, 'item-realocar', { item_id: 'i_c', group_id: 'g3', posicao: '0' })), [['g1', ['i_a', 'i_b']], ['g2', []], ['g3', ['i_c']]]);

  assert.deepEqual(applyShoppingList(config, 'item-realocar', { item_id: 'i_x', group_id: 'g2', posicao: '0' }), { error: 'Item não encontrado.' });
  assert.deepEqual(applyShoppingList(config, 'item-realocar', { item_id: 'i_a', group_id: 'g9', posicao: '0' }), { error: 'Grupo de destino não encontrado.' });
});


const vitrine = (offers, title = 'Escolhas do nosso time', subtitle = '', layout = 'cards') => ({ title, subtitle, layout, offers });
const applyVitrine = (config, action, values) => {
  const result = applyFeaturedOffers(config, action, values);
  assert.ok(result && 'config' in result, `esperava sucesso, veio ${JSON.stringify(result)}`);
  return result.config;
};

test('vitrine: config antiga ou inválida vira vitrine vazia e descarta oferta sem publicação', () => {
  for (const bad of ['{quebrado', '', null, '[1,2]', '{"title":42,"offers":"nenhuma"}']) {
    assert.deepEqual(parseFeaturedOffers(bad), { title: '', subtitle: '', layout: 'cards', offers: [] }, `entrada: ${String(bad)}`);
  }
  const parsed = parseFeaturedOffers(JSON.stringify({
    title: '  Escolhas  do nosso time ', subtitle: 'Separados à mão',
    offers: [
      { id: 'o_8aq1zp', product_id: '118c4fce', name: 'Mochila de rodinhas reforçada', note: 'Cabe caderno universitário e notebook' },
      { id: 'o_sem_pub' },                       // sem product_id: o site não teria o que mostrar
      { product_id: '118c4fce', name: 'Repetida' }, // mesmo produto duas vezes
      { product_id: 'outro' },                   // sem id: ganha um
      { id: 'id inválido!', product_id: 'terceiro' },
      'lixo',
    ],
  }));
  assert.equal(parsed.title, 'Escolhas do nosso time');
  assert.equal(parsed.subtitle, 'Separados à mão');
  assert.deepEqual(parsed.offers.map(o => o.product_id), ['118c4fce', 'outro', 'terceiro']);
  assert.deepEqual(parsed.offers[0], { id: 'o_8aq1zp', product_id: '118c4fce', name: 'Mochila de rodinhas reforçada', note: 'Cabe caderno universitário e notebook' });
  assert.match(parsed.offers[1].id, /^o_[0-9a-z]+$/, 'oferta sem id ganha um id novo');
  assert.match(parsed.offers[2].id, /^o_/, 'id fora do formato é substituído');
  // Config com mais de 12 ofertas é cortada na leitura, nunca derruba a página.
  const demais = parseFeaturedOffers(JSON.stringify({ title: 'T', offers: Array.from({ length: 20 }, (_, n) => ({ product_id: `p${n}` })) }));
  assert.equal(demais.offers.length, FEATURED_OFFERS_MAX);
  // Textos longos são cortados nos limites do contrato.
  const cortado = parseFeaturedOffers({ title: 'T'.repeat(200), subtitle: 'S'.repeat(300), offers: [{ product_id: 'p', name: 'N'.repeat(200), note: 'M'.repeat(200) }] });
  assert.deepEqual([cortado.title.length, cortado.subtitle.length, cortado.offers[0].name.length, cortado.offers[0].note.length], [80, 160, 120, 80]);
});

test('vitrine: só grava o que tem valor e a ida e volta preserva tudo', () => {
  const config = vitrine([
    { id: 'o_1', product_id: 'p1', name: 'Mochila', note: 'Cabe notebook' },
    { id: 'o_2', product_id: 'p2', name: '', note: '' },
  ]);
  const json = JSON.parse(serializeFeaturedOffers(config));
  assert.deepEqual(json, { title: 'Escolhas do nosso time', offers: [{ id: 'o_1', product_id: 'p1', name: 'Mochila', note: 'Cabe notebook' }, { id: 'o_2', product_id: 'p2' }] });
  assert.equal(json.subtitle, undefined, 'subtítulo vazio fica fora do JSON');
  assert.deepEqual(parseFeaturedOffers(serializeFeaturedOffers(config)), config);
  assert.equal(JSON.parse(serializeFeaturedOffers(vitrine([], 'T', 'Sub'))).subtitle, 'Sub');
});

test('vitrine: diagramação ausente, desconhecida, salva e preservada pelas outras ações', () => {
  // Vitrine gravada antes da diagramação existir, e valor que esta versão não conhece: viram "cards".
  assert.equal(parseFeaturedOffers('{"title":"T","offers":[]}').layout, 'cards');
  for (const bad of ['carrossel', '', 42, null, ['grid']])
    assert.equal(parseFeaturedOffers({ title: 'T', layout: bad, offers: [] }).layout, 'cards', `layout: ${String(bad)}`);
  for (const option of FEATURED_LAYOUTS) assert.equal(parseFeaturedOffers({ title: 'T', layout: option.id, offers: [] }).layout, option.id);

  // "cards" é o padrão e fica fora do JSON; as outras são gravadas e voltam iguais.
  assert.equal(JSON.parse(serializeFeaturedOffers(vitrine([], 'T'))).layout, undefined);
  const grade = vitrine([{ id: 'o_1', product_id: 'p1', name: '', note: '' }], 'T', '', 'grid');
  assert.equal(JSON.parse(serializeFeaturedOffers(grade)).layout, 'grid');
  assert.deepEqual(parseFeaturedOffers(serializeFeaturedOffers(grade)), grade);

  // Salvar o cabeçalho troca a diagramação; sem o campo, ela fica como está.
  const comLayout = applyVitrine(grade, 'vitrine-salvar', { title: 'T', layout: 'ranking' });
  assert.equal(comLayout.layout, 'ranking');
  assert.deepEqual(comLayout.offers, grade.offers, 'trocar a diagramação não mexe nas ofertas');
  assert.equal(applyVitrine(grade, 'vitrine-salvar', { title: 'T' }).layout, 'grid', 'campo ausente mantém');
  assert.equal(applyVitrine(grade, 'vitrine-salvar', { title: 'T', layout: 'inventado' }).layout, 'cards');

  // Adicionar, mover e remover oferta não encostam na diagramação.
  const tres = ['p1', 'p2', 'p3'].reduce((cfg, product_id) => applyVitrine(cfg, 'vitrine-oferta-adicionar', { product_id }), vitrine([], 'T', '', 'band'));
  assert.equal(tres.layout, 'band');
  assert.equal(applyVitrine(tres, 'vitrine-oferta-mover', { offer_id: tres.offers[0].id, direcao: '1' }).layout, 'band');
  assert.equal(applyVitrine(tres, 'vitrine-oferta-realocar', { offer_id: tres.offers[2].id, posicao: '0' }).layout, 'band');
  assert.equal(applyVitrine(tres, 'vitrine-oferta-remover', { offer_id: tres.offers[1].id }).layout, 'band');
  assert.equal(addOffersToFeatured(tres, [{ product_id: 'p9', name: 'Nova' }]).config.layout, 'band');
});

test('vitrine: aviso de quantidade fora da faixa de cada diagramação', () => {
  assert.equal(featuredLayoutWarning('cards', 3), '');
  assert.equal(featuredLayoutWarning('grid', 0), '', 'vitrine vazia ainda não tem o que avisar');
  assert.match(featuredLayoutWarning('cards', 9), /2 a 6 ofertas; esta vitrine tem 9/);
  assert.match(featuredLayoutWarning('grid', 2), /4 a 12 ofertas; esta vitrine tem 2/);
  assert.match(featuredLayoutWarning('single', 4), /mostra só a primeira oferta válida; as outras 3/);
  assert.equal(featuredLayoutWarning('single', 1), '');
  assert.equal(featuredLayoutWarning('band', 5), '');
});

test('vitrine: reordenar, renomear e mudar o motivo nunca mudam o id da oferta', () => {
  const config = vitrine([
    { id: 'o_a', product_id: 'p1', name: 'A', note: 'motivo A' },
    { id: 'o_b', product_id: 'p2', name: 'B', note: '' },
    { id: 'o_c', product_id: 'p3', name: '', note: '' },
  ]);
  const ids = cfg => cfg.offers.map(o => o.id);

  assert.deepEqual(ids(applyVitrine(config, 'vitrine-oferta-mover', { offer_id: 'o_c', direcao: '-1' })), ['o_a', 'o_c', 'o_b']);
  assert.deepEqual(ids(applyVitrine(config, 'vitrine-oferta-realocar', { offer_id: 'o_a', posicao: '2' })), ['o_b', 'o_c', 'o_a']);
  assert.deepEqual(ids(applyVitrine(config, 'vitrine-oferta-realocar', { offer_id: 'o_c', posicao: '0' })), ['o_c', 'o_a', 'o_b']);
  // Posição ausente, grande demais ou negativa não derruba a vitrine.
  assert.deepEqual(ids(applyVitrine(config, 'vitrine-oferta-realocar', { offer_id: 'o_a' })), ['o_b', 'o_c', 'o_a']);
  assert.deepEqual(ids(applyVitrine(config, 'vitrine-oferta-realocar', { offer_id: 'o_a', posicao: '99' })), ['o_b', 'o_c', 'o_a']);
  assert.deepEqual(ids(applyVitrine(config, 'vitrine-oferta-realocar', { offer_id: 'o_a', posicao: '-3' })), ['o_a', 'o_b', 'o_c']);

  const renomeada = applyVitrine(config, 'vitrine-oferta-salvar', { offer_id: 'o_a', name: 'Mochila nova', note: 'Outro motivo' });
  assert.deepEqual(renomeada.offers[0], { id: 'o_a', product_id: 'p1', name: 'Mochila nova', note: 'Outro motivo' });
  assert.deepEqual(ids(renomeada), ids(config));
  // Apagar o nome curto é válido: o site volta a usar o nome do produto.
  assert.equal(applyVitrine(config, 'vitrine-oferta-salvar', { offer_id: 'o_a', name: '', note: '' }).offers[0].name, '');

  assert.deepEqual(ids(applyVitrine(config, 'vitrine-oferta-remover', { offer_id: 'o_b' })), ['o_a', 'o_c']);
  for (const action of ['vitrine-oferta-salvar', 'vitrine-oferta-mover', 'vitrine-oferta-realocar', 'vitrine-oferta-remover']) {
    assert.deepEqual(applyFeaturedOffers(config, action, { offer_id: 'o_x', name: 'x' }), { error: 'Oferta não encontrada.' }, action);
  }
  assert.equal(applyFeaturedOffers(config, 'item-mover', { item_id: 'i_1' }), null, 'ação de outro tipo não é desta vitrine');
});

test('vitrine: título obrigatório, publicação única e teto de 12', () => {
  const blank = COMPONENT_KINDS.featured_offers.blank();
  assert.deepEqual(blank, { title: '', subtitle: '', layout: 'cards', offers: [] });

  const comTitulo = applyVitrine(blank, 'vitrine-salvar', { title: '  Escolhas do nosso time  ', subtitle: ' Produtos que separamos à mão ' });
  assert.equal(comTitulo.title, 'Escolhas do nosso time');
  assert.equal(comTitulo.subtitle, 'Produtos que separamos à mão');
  assert.deepEqual(applyFeaturedOffers(comTitulo, 'vitrine-salvar', { title: '   ' }), { error: 'Dê um título à vitrine (ex.: "Escolhas do nosso time").' });
  assert.equal(applyVitrine(comTitulo, 'vitrine-salvar', { title: 'Outro' }).subtitle, '', 'subtítulo some quando o campo vem vazio');

  const uma = applyVitrine(comTitulo, 'vitrine-oferta-adicionar', { product_id: 'p1', note: 'Cabe caderno universitário' });
  assert.deepEqual(uma.offers.map(o => [o.product_id, o.name, o.note]), [['p1', '', 'Cabe caderno universitário']]);
  assert.match(uma.offers[0].id, /^o_[0-9a-z]+$/);
  assert.deepEqual(applyFeaturedOffers(uma, 'vitrine-oferta-adicionar', { product_id: 'p1' }), { error: 'Esta publicação já está na vitrine.' });
  assert.deepEqual(applyFeaturedOffers(uma, 'vitrine-oferta-adicionar', { product_id: ' ' }), { error: 'Escolha uma publicação na busca ou informe o endereço /promocao/<slug>.' });

  // Teto de 12, tanto uma a uma quanto na seleção múltipla.
  let cheia = comTitulo;
  for (let n = 0; n < FEATURED_OFFERS_MAX; n++) cheia = applyVitrine(cheia, 'vitrine-oferta-adicionar', { product_id: `p${n}` });
  assert.equal(cheia.offers.length, FEATURED_OFFERS_MAX);
  assert.deepEqual(applyFeaturedOffers(cheia, 'vitrine-oferta-adicionar', { product_id: 'extra' }), { error: 'A vitrine aceita no máximo 12 ofertas.' });
  assert.equal(new Set(cheia.offers.map(o => o.id)).size, FEATURED_OFFERS_MAX, 'ids não se repetem');

  const emLote = addOffersToFeatured(uma, [{ product_id: 'p1', name: 'Já está' }, { product_id: 'p2', name: 'Nova' }]);
  assert.deepEqual([emLote.added, emLote.skipped], [1, 1]);
  assert.deepEqual(emLote.config.offers.map(o => o.product_id), ['p1', 'p2']);
  assert.equal(emLote.config.offers[0].id, uma.offers[0].id, 'a oferta que já estava mantém o id');
  assert.deepEqual(addOffersToFeatured(cheia, [{ product_id: 'extra', name: 'Extra' }]), { error: 'A vitrine aceita no máximo 12 ofertas; remova alguma antes de adicionar outras.' });

  // O contrato do tipo conta as ofertas como itens da página (publicar exige ao menos um).
  assert.deepEqual(COMPONENT_KINDS.featured_offers.items(uma).map(i => [i.product_id, i.quantity]), [['p1', 1]]);
  assert.equal(publishProblems({ title: 'T', slug: 'volta', description: 'x', items: COMPONENT_KINDS.featured_offers.items(uma).length }).length, 0);
  assert.equal(COMPONENT_KINDS.featured_offers.parse(COMPONENT_KINDS.featured_offers.serialize(uma)).offers[0].id, uma.offers[0].id);
});

test('imagens: topo largo o bastante e og exatamente 1200×630', async () => {
  assert.equal(checkSpecialMedia('hero', jpeg(1600, 600)).ok, true);
  assert.equal(checkSpecialMedia('hero', png(1200, 400)).ok, true);
  assert.match(checkSpecialMedia('hero', jpeg(800, 400)).error, /1000 px/);
  assert.match(checkSpecialMedia('hero', png(1200, 400, 520 * 1024).slice(0)).error, /500 KB/);
  assert.equal(checkSpecialMedia('og', jpeg(OG_WIDTH, OG_HEIGHT)).ok, true);
  assert.match(checkSpecialMedia('og', jpeg(1200, 628)).error, /1200×630/);
  assert.match(checkSpecialMedia('og', new TextEncoder().encode('<svg viewBox="0 0 1200 630"></svg>')).error, /JPG, PNG ou WebP/);

  const key = await specialMediaKey('Volta às aulas', 'og', jpeg(OG_WIDTH, OG_HEIGHT), 'jpg');
  assert.match(key, /^especiais\/volta-as-aulas-og-[0-9a-f]{10}\.jpg$/);
  assert.match(specialMediaUrl(key), /^\/midia\/especiais\//);
  assert.equal(specialKeyFromUrl(specialMediaUrl(key)), key);
  assert.equal(specialKeyFromUrl('https://outro.site/x.png'), null);
});

// PNG com tipo de cor escolhido (6 = RGBA) e WebP mínimo com a bandeira de alfa do VP8X.
const pngColor = (colorType) => { const b = png(480, 480); b[25] = colorType; return b; };
const webpX = (alpha) => {
  const b = new Uint8Array(40);
  b.set([...'RIFF'].map(c => c.charCodeAt(0)));
  b.set([...'WEBP'].map(c => c.charCodeAt(0)), 8);
  b.set([...'VP8X'].map(c => c.charCodeAt(0)), 12);
  b[20] = alpha ? 0x10 : 0x00;
  b[24] = 479; b[27] = 479;
  return b;
};

test('a imagem do card é foto ou ilustração conforme a transparência, e o nome guarda isso', async () => {
  // Sem canal alfa é foto: dá para cortar nas bordas sem aparecer buraco.
  assert.equal(detectCardImageKind(jpeg(480, 480)), 'foto');
  assert.equal(detectCardImageKind(pngColor(2)), 'foto');
  assert.equal(detectCardImageKind(webpX(false)), 'foto');
  assert.equal(detectCardImageKind(pngColor(6)), 'ilustracao');
  assert.equal(detectCardImageKind(pngColor(4)), 'ilustracao');
  assert.equal(detectCardImageKind(webpX(true)), 'ilustracao');
  // Arquivo irreconhecível não vira ilustração por acidente.
  assert.equal(detectCardImageKind(new Uint8Array(10)), 'foto');

  const foto = await specialMediaKey('Joma', 'card', jpeg(480, 480), 'jpg', 'foto');
  const arte = await specialMediaKey('Joma', 'card', jpeg(480, 480), 'jpg', 'ilustracao');
  assert.match(foto, /^especiais\/joma-card-foto-[0-9a-f]{10}\.jpg$/);
  assert.match(arte, /^especiais\/joma-card-[0-9a-f]{10}\.jpg$/);
  // Sem o tipo, o nome continua o de antes: as imagens já publicadas seguem valendo.
  assert.equal(await specialMediaKey('Joma', 'card', jpeg(480, 480), 'jpg'), arte);
  // Só o card leva a marca; nas outras imagens o parâmetro é ignorado.
  assert.match(await specialMediaKey('Joma', 'hero', jpeg(1600, 600), 'jpg', 'foto'), /-hero-[0-9a-f]{10}\.jpg$/);

  assert.equal(cardImageKind(specialMediaUrl(foto)), 'foto');
  assert.equal(cardImageKind(specialMediaUrl(arte)), 'ilustracao');
  assert.equal(cardImageKind(null), 'ilustracao');
});

test('trocar o tipo renomeia o arquivo sem reenviar', async () => {
  const arte = specialMediaUrl(await specialMediaKey('Joma', 'card', jpeg(480, 480), 'jpg', 'ilustracao'));
  const foto = specialMediaUrl(await specialMediaKey('Joma', 'card', jpeg(480, 480), 'jpg', 'foto'));
  assert.equal(specialMediaUrl(cardKeyAs(arte, 'foto')), foto);
  assert.equal(specialMediaUrl(cardKeyAs(foto, 'ilustracao')), arte);
  // Já está no tipo pedido: nada a copiar.
  assert.equal(cardKeyAs(arte, 'ilustracao'), null);
  assert.equal(cardKeyAs(foto, 'foto'), null);
  assert.equal(cardKeyAs('https://outro.site/x.png', 'foto'), null);
});

// ---- Componente "Ofertas dinâmicas" ----

const dinamica = (over = {}) => ({ title: 'Mais ofertas', subtitle: '', layout: 'grid', limit: 8, sort: 'recent', filter: { term: '', tags: [], tags_mode: 'any', category: '' }, ...over });

test('dinâmicas: leitura e gravação da config, com padrões por diagramação', () => {
  // Config vazia, quebrada ou sem filtro nunca lança: vira um componente sem filtro.
  for (const bad of ['{quebrado', '', null, '[1,2]', '{"filter":42}']) {
    const config = parseDynamic(bad);
    assert.equal(hasDynamicFilter(config.filter), false, `entrada: ${String(bad)}`);
    assert.deepEqual([config.layout, config.limit, config.sort], ['grid', 8, 'recent']);
  }
  assert.deepEqual(COMPONENT_KINDS.dynamic_offers.blank(), dinamica({ title: '' }));
  assert.deepEqual(COMPONENT_KINDS.dynamic_offers.items(dinamica()), [], 'não tem itens próprios');

  // Ida e volta preserva tudo, e só o que tem valor é gravado.
  const config = dinamica({ sort: 'discount', limit: 4, layout: 'cards', filter: { term: 'mochila', tags: ['escolar'], tags_mode: 'all', category: 'papelaria' } });
  const json = JSON.parse(serializeDynamicOffers(config));
  assert.deepEqual(json.filter, { term: 'mochila', tags: ['escolar'], tags_mode: 'all', category: 'papelaria' });
  assert.deepEqual(parseDynamic(serializeDynamicOffers(config)), config);
  assert.equal(JSON.parse(serializeDynamicOffers(dinamica({ filter: { term: 'x', tags: [], tags_mode: 'any', category: '' } }))).filter.tags, undefined, 'filtro vazio fica fora do JSON');
  // Limites: teto de 12, e "oferta única" vale sempre 1.
  assert.equal(parseDynamic(JSON.stringify(dinamica({ limit: 50, filter: { term: 'mochila' } }))).limit, 12);
  assert.equal(parseDynamic(JSON.stringify(dinamica({ layout: 'single', limit: 7, filter: { term: 'mochila' } }))).limit, 1);
});

test('dinâmicas: o formulário recusa o que não dá para salvar', () => {
  const blank = COMPONENT_KINDS.dynamic_offers.blank();
  assert.match(readDynamicFields(blank, { title: '  ' }).error, /título/);
  assert.match(readDynamicFields(blank, { title: 'T' }).error, /ao menos um filtro/);
  assert.match(readDynamicFields(blank, { title: 'T', term: 'a' }).error, /2 a 30/);
  assert.match(readDynamicFields(blank, { title: 'T', tags: 'Tag Inválida!' }).error, /slug de tag/);
  assert.match(readDynamicFields(blank, { title: 'T', tags: 'a,b,c,d,e,f' }).error, /no máximo 5/);

  const ok = readDynamicFields(blank, { title: 'Mais ofertas', term: 'mochila', tags: 'escolar, infantil', tags_mode: 'all', category: 'papelaria', sort: 'price', limit: '5', layout: 'ranking' });
  assert.deepEqual(ok.filter, { term: 'mochila', tags: ['escolar', 'infantil'], tags_mode: 'all', category: 'papelaria' });
  assert.deepEqual([ok.sort, ok.limit, ok.layout], ['price', 5, 'ranking']);
  // Campo ausente mantém o que já estava; diagramação desconhecida também.
  const mantido = readDynamicFields(ok, { title: 'Mais ofertas', tags: 'escolar, infantil', term: 'mochila', category: 'papelaria', layout: 'carrossel' });
  assert.deepEqual([mantido.sort, mantido.limit, mantido.layout], ['price', 5, 'ranking']);
  // Apagar os três filtros é recusado.
  assert.match(readDynamicFields(ok, { title: 'Mais ofertas', term: '', tags: '', category: '' }).error, /ao menos um filtro/);
});

test('home /especiais: seção conhecida, posição de 1 a 3 e nome do card', () => {
  assert.equal(listSection('school'), 'school');
  assert.equal(listSection('date'), 'date');
  // Vazio, nulo ou valor antigo nunca tira a página da home: cai em "Por tema".
  assert.equal(listSection(''), 'theme');
  assert.equal(listSection(null), 'theme');
  assert.equal(listSection('colegios'), 'theme');
  assert.equal(sectionLabel('school'), 'Colégios');
  assert.equal(sectionLabel('qualquer coisa'), 'Por tema');

  assert.equal(parseListRank(1), 1);
  assert.equal(parseListRank('3'), 3);
  assert.equal(parseListRank(0), null);
  assert.equal(parseListRank(4), null);
  assert.equal(parseListRank(1.5), null);
  assert.equal(parseListRank(''), null);
  assert.equal(parseListRank(null), null);
  assert.equal(parseListRank('não'), null);

  assert.equal(cardName({ card_title: 'Colégio Santo Agostinho', title: 'Lista de material 2027' }), 'Colégio Santo Agostinho');
  assert.equal(cardName({ card_title: '   ', title: 'Lista de material 2027' }), 'Lista de material 2027');
  assert.equal(cardName({ card_title: null, title: null }), '');
});

test('"Em alta agora": a posição já ocupada vira aviso, nunca impedimento', () => {
  const vizinhas = [
    { id: 2, title: 'Natal 2027', card_title: 'Natal sem susto', list_rank: 1 },
    { id: 3, title: 'Dia das Mães', card_title: null, list_rank: 3 },
  ];
  assert.equal(cardName(rankConflict(1, vizinhas)), 'Natal sem susto');
  assert.equal(cardName(rankConflict(3, vizinhas)), 'Dia das Mães');
  assert.equal(rankConflict(2, vizinhas), null, 'posição livre');
  assert.equal(rankConflict(null, vizinhas), null, 'fora de "Em alta" não disputa nada');
  assert.equal(rankConflict(1, []), null);
});

test('imagem do card: quadrado de 480 px, até 40 KB, PNG com transparência ou JPG', () => {
  assert.equal(checkSpecialMedia('card', png(CARD_SIZE, CARD_SIZE)).ok, true);
  assert.equal(checkSpecialMedia('card', jpeg(CARD_SIZE, CARD_SIZE)).ok, true);
  assert.match(checkSpecialMedia('card', png(300, 300)).error, /480×480 px \(esta tem 300×300\)/);
  assert.match(checkSpecialMedia('card', png(CARD_SIZE, 240)).error, /480×480/);
  assert.match(checkSpecialMedia('card', png(CARD_SIZE, CARD_SIZE, 41 * 1024)).error, /40 KB/);
  assert.match(checkSpecialMedia('card', new Uint8Array([1, 2, 3])).error, /JPG, PNG ou WebP/);
});

test('dinâmicas: contam para publicar e avisam quando o filtro sai caro', () => {
  const comFiltro = { id: 1, page_id: 1, type: 'dynamic_offers', position: 0, config: serializeDynamicOffers(dinamica({ filter: { term: 'mochila', tags: [], tags_mode: 'any', category: '' } })) };
  const semFiltro = { ...comFiltro, id: 2, config: '{"title":"T"}' };
  assert.equal(pageItemCount([comFiltro]), 1, 'um componente dinâmico com filtro já basta para publicar');
  assert.equal(pageItemCount([semFiltro]), 0);
  assert.equal(publishProblems({ title: 'T', slug: 'volta', description: 'x', items: pageItemCount([comFiltro]) }).length, 0);

  const tags = [{ id: 1, slug: 'frete-gratis', total: 28965 }];
  assert.equal(dynamicCostWarning(dinamica({ sort: 'recent' }), { tags, categoryId: null }), '', 'por data é barato');
  assert.match(dynamicCostWarning(dinamica({ sort: 'discount' }), { tags, categoryId: null }), /28965 produtos/);
  assert.equal(dynamicCostWarning(dinamica({ sort: 'discount' }), { tags: [{ id: 2, slug: 'nicho', total: 40 }], categoryId: null }), '', 'tag pequena não é cara');
});
