import { adminify } from './admin.ts';
import { createSpecial, addSpecialOffer, getSpecial, updateSpecial, uploadSpecialImage, saveSpecialItem, saveFeaturedOffers, saveDynamicOffers, findTaxonomy, removeSpecialComponent, publishSpecialPage, searchSpecialOffers, queueOfferUrl, SpecialValidationError } from './mcp-specials.ts';
import { DYNAMIC_SORTS, DYNAMIC_TAGS_MODES, MAX_DYNAMIC_TAGS, MAX_DYNAMIC_LIMIT, DYNAMIC_TERM_MIN, DYNAMIC_TERM_MAX } from './dynamic-offers.ts';
import { searchCatalogPublications } from './mcp-publications.ts';
import { FEATURED_TITLE_MAX, FEATURED_SUBTITLE_MAX, FEATURED_OFFER_NAME_MAX, FEATURED_NOTE_MAX, FEATURED_OFFERS_MAX, FEATURED_LAYOUTS, LIST_SECTIONS, LIST_RANK_MAX, CARD_TITLE_MAX, CARD_NOTE_MAX, CARD_SIZE, SPECIAL_LIMITS } from './specials.ts';
const layoutSchema={type:'string',enum:FEATURED_LAYOUTS.map(l=>l.id),description:`Diagramação da vitrine no site. ${FEATURED_LAYOUTS.map(l=>{const [min,max]=l.ideal;return `${l.id} (${l.label}): ${l.when.toLowerCase()}, ${min===max?`${min} oferta`:`${min} a ${max} ofertas`}`;}).join('; ')}. Omitido mantém a diagramação atual e, numa vitrine nova, vale cards.`};
// Campos da home /especiais, iguais em criar e atualizar: ao editar, o que não vier fica como está.
const backgroundSchema={
  hero_content_background_color:{type:'string',description:'Cor da área do texto do cabeçalho em #RRGGBB; vazio limpa.'},
  hero_content_background_image_url:{type:'string',description:'Imagem de fundo do texto em /midia/especiais/; vazio limpa.'},
  hero_content_background_style:{type:'string',enum:['ruled','solid','fade'],description:'Fundo pautado (ruled), cor lisa (solid) ou transição suave da cor para a imagem (fade).' },
  hero_image_placement:{type:'string',enum:['right','left','top','bottom'],description:'Posição da imagem principal em relação ao texto.'},
  page_background_color:{type:'string',description:'Cor da página em #RRGGBB; vazio limpa.'},
  page_background_image_url:{type:'string',description:'Imagem existente em /midia/especiais/; vazio remove.'},
  page_background_repeat:{type:'string',enum:['repeat','no-repeat'],description:'Repetir a imagem ou mostrar uma vez.'},
  page_background_position_x:{type:'string',enum:['left','center','right']},
  page_background_position_y:{type:'string',enum:['top','center','bottom']},
};
const homeSchema={
  list_section:{type:'string',enum:LIST_SECTIONS.map(s=>s.id),description:`Seção da página /especiais: ${LIST_SECTIONS.map(s=>`${s.id} (${s.label})`).join('; ')}. Omitido ou desconhecido, a página aparece em "Por tema".`},
  list_rank:{type:['integer','null'],minimum:1,maximum:LIST_RANK_MAX,description:`Posição no bloco "Em alta agora": 1 (destaque), 2 ou ${LIST_RANK_MAX}. null tira a página do bloco. Duas páginas na mesma posição são aceitas; o editor avisa.`},
  card_title:{type:'string',description:`Nome curto do card ("Colégio Santo Agostinho"), até ${CARD_TITLE_MAX} caracteres. Vazio usa o título da página.`},
  card_note:{type:'string',description:`Linha de apoio do card ("1º ao 6º ano", "9 de maio"), até ${CARD_NOTE_MAX} caracteres. Vazio limpa.`},
  listed:{type:'integer',enum:[0,1],description:'1 mostra a página na home /especiais (padrão); 0 a tira da lista — ela continua no ar e no sitemap.'},
};
interface Env { DB: D1Database; CATALOG_DB: D1Database; CATEGORY_MEDIA?: R2Bucket }
const MCP_URL = 'https://manager.descontobom.com/mcp';
export const MCP_KEY_NAME_MAX = 40;
export const MCP_KEYS_MAX = 20;
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const jsonHeaders = { 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' };
const digest = async (v: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))), b=>b.toString(16).padStart(2,'0')).join('');
export interface McpKeyRow { id:string; name:string; created_at:string; last_used:string|null }
/** Chaves em ordem de criação, da mais nova para a mais antiga. */
export function listMcpKeys(db:D1Database) {
  return db.prepare('SELECT id,name,created_at,last_used FROM mcp_api_keys ORDER BY created_at DESC, id DESC').all<McpKeyRow>();
}
/** Gera uma chave nova; devolve o texto, que não volta a ser exibido. */
export async function createMcpKey(db:D1Database,name:string):Promise<string> {
  const key='dbmcp_'+Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
  await db.prepare('INSERT INTO mcp_api_keys(id,name,key_hash,created_at) VALUES(?,?,?,?)')
    .bind(crypto.randomUUID(),name,await digest(key),new Date().toISOString()).run();
  return key;
}
/** Marca o uso no máximo a cada 5 min: evita uma escrita por requisição. */
const USE_INTERVAL = 5*60*1000;
export async function authenticateMcpKey(db:D1Database,bearer:string):Promise<McpKeyRow|null> {
  if(!bearer) return null;
  const row=await db.prepare('SELECT id,name,created_at,last_used FROM mcp_api_keys WHERE key_hash=?').bind(await digest(bearer.toLowerCase())).first<McpKeyRow>();
  if(!row) return null;
  const now=new Date();
  if(!row.last_used || now.getTime()-Date.parse(row.last_used)>USE_INTERVAL)
    await db.prepare('UPDATE mcp_api_keys SET last_used=? WHERE id=?').bind(now.toISOString(),row.id).run();
  return row;
}
const whenLabel = (iso:string|null) => {
  if(!iso) return 'nunca';
  const diff=Date.now()-Date.parse(iso);
  if(!Number.isFinite(diff)) return 'nunca';
  const min=Math.round(diff/60000);
  if(min<1) return 'agora há pouco';
  if(min<60) return `há ${min} min`;
  const h=Math.round(min/60);
  if(h<24) return `há ${h} h`;
  const d=Math.round(h/24);
  return d<30?`há ${d} ${d===1?'dia':'dias'}`:new Date(iso).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'});
};
export async function mcpKeyPage(req:Request,env:Env,headers:Record<string,string>):Promise<Response> {
  let newKey='', newKeyName='', problem='';
  if (req.method==='POST') {
    if (req.headers.get('Origin') !== new URL(req.url).origin) return new Response('Origem inválida',{status:403,headers});
    const form=await req.formData(), action=String(form.get('action')||'');
    if(action==='generate') {
      const name=String(form.get('name')||'').trim().replace(/\s+/g,' ').slice(0,MCP_KEY_NAME_MAX);
      const total=await env.DB.prepare('SELECT COUNT(*) AS n FROM mcp_api_keys').first<{n:number}>();
      // Nome repetido quase sempre é a tela reenviada pelo F5: criaria uma gêmea indistinguível na lista.
      const repeated=name?await env.DB.prepare('SELECT 1 FROM mcp_api_keys WHERE name=? COLLATE NOCASE').bind(name).first():null;
      if(!name) problem='Dê um nome à chave para saber depois qual cliente usa cada uma.';
      else if(repeated) problem=`Já existe uma chave chamada "${name}". Use outro nome ou revogue a atual.`;
      else if((total?.n??0)>=MCP_KEYS_MAX) problem=`Limite de ${MCP_KEYS_MAX} chaves. Revogue alguma antes de gerar outra.`;
      else { newKey=await createMcpKey(env.DB,name); newKeyName=name; }
    } else if(action==='revoke') {
      const id=String(form.get('id')||'');
      const row=await env.DB.prepare('SELECT name FROM mcp_api_keys WHERE id=?').bind(id).first<{name:string}>();
      if(!row) return new Response('Chave não encontrada',{status:404,headers});
      await env.DB.prepare('DELETE FROM mcp_api_keys WHERE id=?').bind(id).run();
      return Response.redirect(new URL(`/integracoes/mcp?revogada=${encodeURIComponent(row.name)}`,req.url).toString(),303);
    } else return new Response('Ação inválida',{status:400,headers});
  } else if(req.method!=='GET') return new Response('Método não permitido',{status:405,headers});
  const keys=(await listMcpKeys(env.DB)).results??[];
  const configured=keys.length>0;
  const revoked=new URL(req.url).searchParams.get('revogada');
  const body=`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Integrações MCP | Manager</title><style>
  .mcp-wrap{max-width:960px}.mcp-intro{color:#746c81;line-height:1.5}.mcp-panel{background:#fff;border:1px solid #e9e5ef;border-radius:16px;padding:24px;margin:18px 0}.mcp-badge{display:inline-block;border-radius:99px;padding:5px 10px;background:${configured?'#e7f7ee':'#f3f2f5'};color:${configured?'#187044':'#71697b'};font-weight:700;font-size:12px}.mcp-url,.mcp-key{display:block;background:#f7f4fc;border:1px solid #e8def8;border-radius:10px;padding:14px;overflow-wrap:anywhere;font:13px ui-monospace,monospace}.mcp-key{color:#54219a;font-weight:700}.mcp-warning{padding:14px;border-radius:10px;background:#fff4de;color:#79500d}.mcp-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}.mcp-cards{display:grid;grid-template-columns:1fr 1fr;gap:12px}.mcp-tool{border:1px solid #eee8f5;border-radius:12px;padding:16px}.mcp-tool p{color:#746c81;margin:7px 0 0}.mcp-panel h2{margin-top:0}.mcp-hint{display:block;margin-top:8px;font-size:13px}.mcp-table{width:100%;border-collapse:collapse;margin:16px 0}.mcp-table th{text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#8a8294;padding:0 12px 8px 0;border-bottom:1px solid #eee8f5}.mcp-table td{padding:12px 12px 12px 0;border-bottom:1px solid #f3eff8;vertical-align:middle}.mcp-table tr:last-child td{border-bottom:0}.mcp-never{color:#8a8294}.mcp-row-action{width:1%;white-space:nowrap;padding-right:0}.mcp-new{margin-top:4px}.mcp-new label{display:block;font-weight:600;font-size:14px}.mcp-new input{flex:1;min-width:220px;border:1px solid #e0d9ea;border-radius:10px;padding:10px 12px;font:inherit}.mcp-new .mcp-intro{margin:8px 0 0;font-size:13px}@media(max-width:700px){.mcp-cards{grid-template-columns:1fr}.mcp-table,.mcp-table tbody,.mcp-table tr,.mcp-table td{display:block;width:auto}.mcp-table thead{display:none}.mcp-table tr{border-bottom:1px solid #f3eff8;padding:10px 0}.mcp-table td{border:0;padding:2px 0}.mcp-row-action{padding-top:8px}}
  </style></head><body><header></header><main><div class="mcp-wrap"><div class="page-heading"><div><div class="page-kicker">Integrações</div><h1>Integração MCP</h1><p class="mcp-intro">Conecte um assistente de IA ao Manager para preparar páginas especiais e adicionar ofertas.</p></div></div>
  ${newKey?`<div class="mcp-warning" role="status"><strong>Copie a chave agora.</strong> Ela aparece somente nesta tela; depois só resta revogar e gerar outra. As chaves já existentes continuam valendo.<code class="mcp-key">${esc(newKey)}</code><span class="mcp-hint">Chave de ${esc(newKeyName)}.</span></div>`:''}
  ${problem?`<div class="mcp-warning" role="alert">${esc(problem)}</div>`:''}
  ${revoked?`<div class="mcp-warning" role="status">Chave <strong>${esc(revoked)}</strong> revogada. Quem usava essa chave perdeu o acesso; as outras continuam valendo.</div>`:''}
  <section class="mcp-panel"><h2>Conexão</h2><span class="mcp-badge">${configured?`${keys.length} ${keys.length===1?'chave ativa':'chaves ativas'}`:'Nenhuma chave'}</span><p class="mcp-intro">Endereço do servidor MCP</p><code class="mcp-url">${MCP_URL}</code><p class="mcp-intro">Use um cliente MCP com transporte HTTP e configure o cabeçalho <code>Authorization: Bearer SUA_CHAVE</code>. A chave permite criar e editar páginas especiais; compartilhe apenas com clientes de sua confiança.</p></section>
  <section class="mcp-panel"><h2>Chaves de acesso</h2><p class="mcp-intro">Uma chave por cliente: assim dá para revogar só o que você quer, sem derrubar os outros. Gerar uma chave nova não mexe nas que já existem.</p>
  ${configured?`<table class="mcp-table"><thead><tr><th>Nome</th><th>Criada</th><th>Último uso</th><th></th></tr></thead><tbody>${keys.map(k=>`<tr><td><strong>${esc(k.name)}</strong></td><td>${esc(whenLabel(k.created_at))}</td><td${k.last_used?'':' class="mcp-never"'}>${esc(whenLabel(k.last_used))}</td><td class="mcp-row-action"><form method="post" data-confirm-msg="Revogar a chave &quot;${esc(k.name)}&quot;? Quem a usa perde o acesso agora."><input type="hidden" name="action" value="revoke"><input type="hidden" name="id" value="${esc(k.id)}"><button class="danger">Revogar</button></form></td></tr>`).join('')}</tbody></table>`:'<p class="mcp-intro">Nenhuma chave gerada. Sem chave, o servidor MCP recusa toda requisição.</p>'}
  ${keys.length>=MCP_KEYS_MAX?`<p class="mcp-intro">Limite de ${MCP_KEYS_MAX} chaves atingido. Revogue alguma para gerar outra.</p>`:`<form method="post" class="mcp-new"><input type="hidden" name="action" value="generate"><label for="mcp-name">Nome da nova chave</label><div class="mcp-actions"><input id="mcp-name" name="name" maxlength="${MCP_KEY_NAME_MAX}" required placeholder="Claude Desktop do Pedro" autocomplete="off"><button>Gerar chave</button></div><p class="mcp-intro">Para você saber de quem é cada chave. Até ${MCP_KEY_NAME_MAX} caracteres.</p></form>`}</section>
  <section class="mcp-panel"><h2>Ferramentas disponíveis</h2><div class="mcp-cards"><div class="mcp-tool"><strong>Criar página especial</strong><p>Define textos, cores, SEO, grupos e itens, além da seção, da posição em "Em alta agora" e do card da página /especiais. Por padrão, cria um rascunho com prévia; pode publicar quando solicitado explicitamente.</p></div><div class="mcp-tool"><strong>Adicionar publicação</strong><p>Vincula uma oferta existente a um grupo da página. Pode criar o grupo se necessário.</p></div><div class="mcp-tool"><strong>Consultar páginas</strong><p>Lista páginas ou recupera conteúdo, itens e ofertas vinculadas.</p></div><div class="mcp-tool"><strong>Atualizar página</strong><p>Altera textos, cores, nota, SEO e a presença na página /especiais (seção, "Em alta agora", nome curto e linha de apoio do card), com verificação de versão opcional.</p></div><div class="mcp-tool"><strong>Enviar imagem</strong><p>Atualiza a imagem do topo, a de compartilhamento, a do card (480×480), a do fundo da página ou a do cabeçalho, respeitando as regras do editor.</p></div><div class="mcp-tool"><strong>Salvar item</strong><p>Cria ou edita itens e vincula ou desvincula publicações.</p></div><div class="mcp-tool"><strong>Salvar ofertas selecionadas</strong><p>Cria ou edita uma vitrine de até 12 ofertas escolhidas à mão, com título, subtítulo, diagramação (cards, destaque, grade, ranking, oferta única ou faixa colorida) e o motivo de cada escolha.</p></div><div class="mcp-tool"><strong>Salvar ofertas dinâmicas</strong><p>Cria ou edita um componente que mostra sozinho as ofertas de um filtro: termo, tags e categoria, com ordenação, quantidade e diagramação.</p></div><div class="mcp-tool"><strong>Buscar tags e categorias</strong><p>Procura tags e categorias por nome ou slug, com o total de produtos de cada uma.</p></div><div class="mcp-tool"><strong>Remover componente</strong><p>Apaga uma lista, uma vitrine ou um componente dinâmico inteiro. Definitivo: componente com conteúdo exige confirmação.</p></div><div class="mcp-tool"><strong>Publicar ou voltar para rascunho</strong><p>Põe no ar uma página que já existe, com as mesmas conferências do editor, ou tira do ar deixando só o link de prévia.</p></div><div class="mcp-tool"><strong>Enviar desconto para a fila</strong><p>Manda o link de uma oferta para a mesma fila da tela Envios: uma Spider conectada processa e publica.</p></div><div class="mcp-tool"><strong>Buscar publicações</strong><p>Pesquisa ofertas no catálogo por nome, loja ou endereço.</p></div><div class="mcp-tool"><strong>Consultar catálogo</strong><p>Pesquisa publicações por nome, categoria, tags e status, com paginação.</p></div></div></section></div></main></body></html>`;
  return new Response(adminify(body,'mcp'),{headers});
}
const quantitySchema={type:'integer',minimum:1,maximum:99,description:'Quantas vezes comprar a oferta (não quantas unidades a escola pede). Omitido vale 1.'};
const itemSchema={type:'object',additionalProperties:false,properties:{name:{type:'string',description:'Nome curto do item, até 120 caracteres.'},description:{type:'string',description:'Detalhes opcionais, até 300 caracteres.'},publication:{type:'string',description:'Slug ou URL da oferta em descontobom.com, opcional.'},quantity:quantitySchema},required:['name']};
export const MCP_TOOLS = [
  {name:'criar_pagina_especial',description:'Cria uma página especial completa, com personalização e grupos. Por padrão cria rascunho; publish=true publica explicitamente. URLs de imagem devem ser mídias já cadastradas em /midia/especiais/. list_section, list_rank, card_title, card_note e listed definem como a página aparece na home /especiais; com publish=true e o card incompleto, a resposta traz warning com o que falta.',inputSchema:{type:'object',additionalProperties:false,properties:{title:{type:'string'},description:{type:'string'},slug:{type:'string'},label:{type:'string'},notice:{type:'string'},background_color:{type:'string',description:'Cor em #RRGGBB.'},hero_image_url:{type:'string'},hero_image_alt:{type:'string'},seo_title:{type:'string'},seo_description:{type:'string'},og_title:{type:'string'},og_description:{type:'string'},og_image_url:{type:'string'},note:{type:'string'},...backgroundSchema,...homeSchema,publish:{type:'boolean',default:false},groups:{type:'array',minItems:1,maxItems:20,items:{type:'object',additionalProperties:false,properties:{name:{type:'string'},items:{type:'array',items:itemSchema}},required:['name','items']}}},required:['title','description','groups']}},
  {name:'adicionar_publicacao_pagina_especial',description:'Adiciona uma publicação existente a uma lista da página especial; se o grupo não existir, cria o grupo. Repetir a mesma oferta no mesmo grupo não duplica.',inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},group_name:{type:'string'},publication:{type:'string',description:'Slug ou URL de /promocao/ no DescontoBom.'},name:{type:'string',description:'Nome curto opcional; usa o nome do produto se omitido.'},description:{type:'string'},quantity:quantitySchema},required:['page_id','group_name','publication']}},
  {name:'obter_pagina_especial',description:'Lista páginas especiais ou obtém todos os campos e itens de uma página por ID ou slug, incluindo os campos da home /especiais (list_section, list_rank, card_title, card_note, card_image_url e listed).',annotations:{readOnlyHint:true},inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},slug:{type:'string'}}}},
  {name:'atualizar_pagina_especial',description:'Atualiza parcialmente textos, cor, nota, SEO e os campos da home /especiais (list_section, list_rank, card_title, card_note, listed). O campo que não vier fica como está; list_rank: null tira a página de "Em alta agora". Não altera slug nem status. Valor inválido é recusado sem gravar nada. expected_updated_at detecta conflitos.',inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},expected_updated_at:{type:'string'},title:{type:'string'},description:{type:'string'},label:{type:'string'},notice:{type:'string'},note:{type:'string'},background_color:{type:'string'},hero_image_alt:{type:'string'},seo_title:{type:'string'},seo_description:{type:'string'},og_title:{type:'string'},og_description:{type:'string'},...backgroundSchema,...homeSchema},required:['page_id']}},
  {name:'enviar_imagem_especial',description:`Envia imagem em base64 sem data:, validando conteúdo e dimensões. kind hero (imagem principal), hero_background (fundo do texto), og (1200×630), card (${CARD_SIZE}×${CARD_SIZE}, até ${SPECIAL_LIMITS.card.maxBytes/1024} KB) ou background (fundo da página).`,inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},kind:{type:'string',enum:['hero','og','card','background','hero_background']},content:{type:'string'},alt:{type:'string',description:'Texto alternativo, somente para hero.'}},required:['page_id','kind','content']}},
  {name:'salvar_item_pagina_especial',description:'Cria ou edita item. Com item_id preserva o identificador; publication vazia desvincula a oferta. Sem quantity, a quantidade atual do item é mantida.',inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},group_name:{type:'string'},name:{type:'string'},description:{type:'string'},item_id:{type:'string'},publication:{type:'string'},quantity:quantitySchema},required:['page_id','group_name','name','description']}},
  {name:'salvar_ofertas_selecionadas_pagina_especial',description:`Cria ou edita uma vitrine "Ofertas selecionadas" de uma página especial. Sem component_id cria o componente (no fim da página ou na position pedida) e title e offers são obrigatórios. Com component_id edita a vitrine existente: o campo que não vier fica como está — dá para enviar só page_id, component_id e layout para trocar a diagramação — subtitle vazio limpa o subtítulo, e offers, quando vem, substitui a lista inteira na ordem enviada, preservando o id das ofertas que continuam na vitrine. Até ${FEATURED_OFFERS_MAX} ofertas, sem repetir publicação. Se alguma publicação não existir, nada é gravado.`,inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},component_id:{type:'integer',description:'Vitrine existente a editar; omitido cria uma nova.'},position:{type:'integer',minimum:0,description:'Posição do componente na página; omitido cria no fim e mantém a posição ao atualizar.'},expected_updated_at:{type:'string',description:'updated_at lido da página; detecta edição concorrente.'},title:{type:'string',description:`Título da vitrine, até ${FEATURED_TITLE_MAX} caracteres. Obrigatório ao criar.`},subtitle:{type:'string',description:`Subtítulo opcional, até ${FEATURED_SUBTITLE_MAX} caracteres. Vazio limpa.`},layout:layoutSchema,offers:{type:'array',minItems:1,maxItems:FEATURED_OFFERS_MAX,description:'Obrigatório ao criar; ao editar, substitui a lista inteira.',items:{type:'object',additionalProperties:false,properties:{publication:{type:'string',description:'Slug ou URL de /promocao/ no DescontoBom.'},name:{type:'string',description:`Nome curto opcional, até ${FEATURED_OFFER_NAME_MAX}; vazio usa o nome do produto.`},note:{type:'string',description:`Motivo da escolha, até ${FEATURED_NOTE_MAX} caracteres.`}},required:['publication']}}},required:['page_id']}},
  {name:'salvar_ofertas_dinamicas_pagina_especial',description:`Cria ou edita um componente "Ofertas dinâmicas" de uma página especial: em vez de ofertas escolhidas à mão, ele guarda um filtro (termo, tags e/ou categoria) e mostra o que atende a ele no momento em que a página é montada. Sem component_id cria: exige page_id, title e ao menos um filtro. Com component_id edita: o campo que não vier fica como está, e term "", tags [] ou category "" limpam aquele filtro — ficar sem nenhum é recusado. Os filtros preenchidos se somam (E). Slug de tag ou categoria que não existe é recusado sem gravar, com sugestões parecidas; use buscar_tags_categorias para achar o slug certo. A resposta traz a config gravada e as ofertas que entrariam agora (sem descontar as que já aparecem em outro componente da página).`,inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},component_id:{type:'integer',description:'Componente existente a editar; omitido cria um novo.'},position:{type:'integer',minimum:0,description:'Posição do componente na página; omitido cria no fim.'},expected_updated_at:{type:'string',description:'updated_at lido da página; detecta edição concorrente.'},title:{type:'string',description:`Título do componente, até ${FEATURED_TITLE_MAX} caracteres. Obrigatório ao criar.`},subtitle:{type:'string',description:`Subtítulo opcional, até ${FEATURED_SUBTITLE_MAX} caracteres. Vazio limpa.`},layout:layoutSchema,limit:{type:'integer',minimum:1,maximum:MAX_DYNAMIC_LIMIT,description:`Quantas ofertas mostrar (1 a ${MAX_DYNAMIC_LIMIT}). Omitido usa o padrão da diagramação; em "single" vale sempre 1.`},sort:{type:'string',enum:DYNAMIC_SORTS.map(option=>option.id),description:'recent (mais recentes, padrão), discount (maior desconto) ou price (menor preço).'},term:{type:'string',description:`Termo da busca, de ${DYNAMIC_TERM_MIN} a ${DYNAMIC_TERM_MAX} caracteres. Vazio limpa.`},tags:{type:'array',maxItems:MAX_DYNAMIC_TAGS,items:{type:'string'},description:`Até ${MAX_DYNAMIC_TAGS} slugs de tag. Lista vazia limpa.`},tags_mode:{type:'string',enum:DYNAMIC_TAGS_MODES.map(option=>option.id),description:'any: qualquer uma das tags (padrão). all: todas ao mesmo tempo.'},category:{type:'string',description:'Slug da categoria. Vazio limpa.'}},required:['page_id']}},
  {name:'buscar_tags_categorias',description:'Procura tags e categorias por nome ou slug e devolve slug, nome e total de produtos, até 20. É o caminho para descobrir os slugs certos antes de montar o filtro de um componente de ofertas dinâmicas.',annotations:{readOnlyHint:true},inputSchema:{type:'object',additionalProperties:false,properties:{q:{type:'string',description:'Parte do nome ou do slug; vazio lista os maiores.'},type:{type:'string',enum:['tag','category','both'],default:'both'},limit:{type:'integer',minimum:1,maximum:20,default:20}}}},
  {name:'publicar_pagina_especial',description:'Põe no ar uma página especial que já existe, ou tira dela voltando para rascunho. Identifique a página por page_id ou slug e informe status: "published" ou "draft". Publicar confere o mesmo que o editor (título, endereço, descrição e ao menos um item ou oferta) e recusa sem gravar quando falta algo. Pedir o status que a página já tem não altera nada (changed: false). Publicada e listada sem nome curto, seção ou imagem do card, a resposta traz warning com o que falta — a publicação acontece do mesmo jeito. published_at guarda a primeira publicação. Para criar uma página já publicada, use criar_pagina_especial com publish=true.',inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},slug:{type:'string',description:'Alternativa ao page_id.'},status:{type:'string',enum:['published','draft'],description:'published põe no ar; draft tira do ar e deixa só o link de prévia.'},expected_updated_at:{type:'string',description:'updated_at lido da página; detecta edição concorrente.'}},required:['status']}},
  {name:'remover_componente_pagina_especial',description:'Remove um componente inteiro da página especial — a lista de compras, a vitrine de ofertas selecionadas ou o componente de ofertas dinâmicas — com tudo o que ele guarda, e renumera os que ficam. Não há como desfazer: um componente que ainda tem itens só é removido com force=true. Use obter_pagina_especial para descobrir o component_id.',annotations:{destructiveHint:true,idempotentHint:false},inputSchema:{type:'object',additionalProperties:false,properties:{page_id:{type:'integer'},component_id:{type:'integer',description:'Componente a remover, como devolvido por obter_pagina_especial.'},force:{type:'boolean',default:false,description:'Confirma a remoção quando o componente ainda tem itens ou ofertas.'},expected_updated_at:{type:'string',description:'updated_at lido da página; detecta edição concorrente.'}},required:['page_id','component_id']}},
  {name:'enviar_desconto_para_fila',description:'Envia o link de uma oferta de loja para a fila de publicação do Manager, a mesma da tela /envios. Uma Spider conectada abre a página, extrai os dados e publica a oferta — isso leva alguns minutos e não acontece nesta chamada. Use para um endereço de loja (produto em promoção), nunca para um link de descontobom.com. O mesmo endereço aguardando ou em processamento não entra duas vezes: a resposta traz duplicate=true com o envio que já existe. Acompanhe em https://manager.descontobom.com/envios.',inputSchema:{type:'object',additionalProperties:false,properties:{url:{type:'string',description:'Endereço público da oferta na loja, com http:// ou https://, até 2048 caracteres. Mantenha a URL como está: parâmetros e variações do produto fazem parte dela.'}},required:['url']}},
  {name:'buscar_publicacoes',description:'Busca publicações por texto ou URL, opcionalmente filtrando por nome ou ID da loja.',annotations:{readOnlyHint:true},inputSchema:{type:'object',additionalProperties:false,properties:{q:{type:'string'},store:{anyOf:[{type:'string'},{type:'integer',minimum:1}]},limit:{type:'integer',minimum:1,maximum:20}},required:['q']}},
  {name:'buscar_publicacoes_catalogo',description:'Pesquisa a publicação atual de cada produto combinando nome, categoria, tags e status registrado, ordenadas por data decrescente. Tags são cumulativas (todas devem estar presentes). Use next_cursor para a próxima página. status filtra o valor gravado; state é o estado calculado na exibição.',annotations:{readOnlyHint:true},inputSchema:{type:'object',additionalProperties:false,properties:{q:{type:'string',description:'Nome do produto, com busca por prefixo e sem distinção de acentos; mínimo 2 caracteres.'},category:{anyOf:[{type:'string',description:'Slug da categoria.'},{type:'integer',minimum:1,description:'ID da categoria.'}]},tags:{type:'array',maxItems:8,items:{type:'string'},description:'Slugs das tags; a oferta deve possuir todas.'},status:{type:'string',enum:['active','expired'],description:'Status gravado no catálogo. Pode diferir de state, que considera validade e última conferência.'},limit:{type:'integer',minimum:1,maximum:20,default:20},cursor:{type:'string',description:'next_cursor devolvido pela página anterior, com os mesmos filtros.'}}}},
];
const TOOL_HANDLERS:Record<string,(env:Env,args:unknown)=>Promise<Record<string,unknown>>> = {
  criar_pagina_especial:createSpecial,
  adicionar_publicacao_pagina_especial:addSpecialOffer,
  obter_pagina_especial:getSpecial,
  atualizar_pagina_especial:updateSpecial,
  enviar_imagem_especial:uploadSpecialImage,
  salvar_item_pagina_especial:saveSpecialItem,
  salvar_ofertas_selecionadas_pagina_especial:saveFeaturedOffers,
  salvar_ofertas_dinamicas_pagina_especial:saveDynamicOffers,
  buscar_tags_categorias:findTaxonomy,
  remover_componente_pagina_especial:removeSpecialComponent,
  publicar_pagina_especial:publishSpecialPage,
  enviar_desconto_para_fila:queueOfferUrl,
  buscar_publicacoes:searchSpecialOffers,
  buscar_publicacoes_catalogo:searchCatalogPublications,
};
function rpc(id:unknown,result:unknown,status=200) { return Response.json({jsonrpc:'2.0',id,result},{status,headers:jsonHeaders}); }
function error(id:unknown,code:number,message:string,status=200) { return Response.json({jsonrpc:'2.0',id,error:{code,message}},{status,headers:jsonHeaders}); }
export async function mcpEndpoint(req:Request,env:Env):Promise<Response> {
  const origin=req.headers.get('Origin');
  if(origin && origin!==new URL(req.url).origin) return new Response('Origem inválida',{status:403,headers:jsonHeaders});
  const bearer=req.headers.get('Authorization')?.match(/^Bearer\s+(dbmcp_[0-9a-f]{64})$/i)?.[1] || '';
  if (!await authenticateMcpKey(env.DB,bearer)) return new Response('Não autorizado',{status:401,headers:{...jsonHeaders,'WWW-Authenticate':'Bearer realm="DescontoBom MCP"'}});
  if(req.method==='GET' || req.method==='DELETE') return new Response(null,{status:405,headers:{...jsonHeaders,Allow:'POST'}});
  if(req.method!=='POST') return new Response('Método não permitido',{status:405,headers:{...jsonHeaders,Allow:'POST'}});
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type')||'')) return new Response('Content-Type deve ser application/json',{status:415,headers:jsonHeaders});
  const maxImage=750*1024, maxDefault=131072;
  if(Number(req.headers.get('Content-Length')||0)>maxImage) return new Response('Requisição grande demais',{status:413,headers:jsonHeaders});
  const reader=req.body?.getReader(); let size=0, raw=''; const decoder=new TextDecoder();
  if(reader) { while(true) { const part=await reader.read(); if(part.done) break; size+=part.value.length; if(size>maxImage) {await reader.cancel();return new Response('Requisição grande demais',{status:413,headers:jsonHeaders});} raw+=decoder.decode(part.value,{stream:true}); } raw+=decoder.decode(); }
  let msg:any; try {msg=JSON.parse(raw)} catch {return error(null,-32700,'JSON inválido',400)}
  if(size>maxDefault && !(msg?.method==='tools/call' && msg?.params?.name==='enviar_imagem_especial')) return new Response('Requisição grande demais',{status:413,headers:jsonHeaders});
  if(!msg || Array.isArray(msg) || msg.jsonrpc!=='2.0' || typeof msg.method!=='string' || (msg.id!==undefined && typeof msg.id!=='string' && !(typeof msg.id==='number' && Number.isSafeInteger(msg.id)))) return error(null,-32600,'Requisição inválida',400);
  if(msg.id===undefined) return new Response(null,{status:202,headers:jsonHeaders});
  const version=req.headers.get('MCP-Protocol-Version');
  if(version && !['2025-03-26','2025-06-18','2025-11-25','2026-07-28'].includes(version)) return error(msg.id,-32600,'Versão MCP não suportada',400);
  const modern=version==='2026-07-28';
  if (modern) {
    const meta=msg.params?._meta;
    let name=req.headers.get('Mcp-Name');
    try { if(name?.startsWith('=?base64?') && name.endsWith('?=')) name=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(Uint8Array.from(atob(name.slice(9,-2)),c=>c.charCodeAt(0))); } catch { return error(msg.id,-32020,'Cabeçalho Mcp-Name inválido',400); }
    if (meta?.['io.modelcontextprotocol/protocolVersion']!==version || req.headers.get('Mcp-Method')!==msg.method || (msg.method==='tools/call' && name!==msg.params?.name)) return error(msg.id,-32020,'Cabeçalhos MCP não correspondem à requisição',400);
    if(!meta?.['io.modelcontextprotocol/clientInfo'] || !meta?.['io.modelcontextprotocol/clientCapabilities']) return error(msg.id,-32602,'Metadados do cliente MCP ausentes',400);
  }
  if(msg.method==='server/discover' && modern) return rpc(msg.id,{resultType:'complete',supportedVersions:['2026-07-28','2025-11-25','2025-06-18','2025-03-26'],capabilities:{tools:{}},_meta:{'io.modelcontextprotocol/serverInfo':{name:'descontobom-manager',version:'1.0.0'}},instructions:'Páginas são criadas como rascunho, salvo publish=true.'});
  if(msg.method==='initialize') { const requested=msg.params?.protocolVersion; return rpc(msg.id,{protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(requested)?requested:'2025-11-25',capabilities:{tools:{listChanged:false}},serverInfo:{name:'descontobom-manager',version:'1.0.0'},instructions:'Use ferramentas apenas para as ações solicitadas pelo usuário. Páginas são criadas como rascunho salvo publish=true.'}); }
  if(msg.method==='ping') return rpc(msg.id,{});
  if(msg.method==='tools/list') return rpc(msg.id,{...(modern?{resultType:'complete'}:{}),tools:MCP_TOOLS});
  if(msg.method==='tools/call') {
    const name=msg.params?.name;
    if(typeof name!=='string' || !Object.hasOwn(TOOL_HANDLERS,name)) return error(msg.id,-32602,'Ferramenta desconhecida.');
    try { const result=await TOOL_HANDLERS[name](env,msg.params?.arguments); return rpc(msg.id,{...(modern?{resultType:'complete'}:{}),content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result}); }
    catch(e) { if (!(e instanceof SpecialValidationError)) console.error('Falha na ferramenta MCP', e); const message=e instanceof SpecialValidationError?e.message:'Não foi possível concluir a operação.'; return rpc(msg.id,{...(modern?{resultType:'complete'}:{}),isError:true,content:[{type:'text',text:message}]}); }
  }
  return error(msg.id,-32601,'Método não encontrado.',modern?404:200);
}
