import { parseDynamic, readDynamicFields, COMPONENT_KINDS } from './specials.ts';
import { serializeDynamicOffers, describeDynamicFilter, dynamicCostWarning, resolveDynamicFilter, searchDynamicOffers, searchTaxonomy, DYNAMIC_SORTS, DYNAMIC_TAGS_MODES, MAX_DYNAMIC_TAGS, MAX_DYNAMIC_LIMIT, DYNAMIC_TERM_MIN, DYNAMIC_TERM_MAX, type DynamicOffersConfig } from './dynamic-offers.ts';
import { isValidSlug, normalizeSlug, parsePromotionSlug, newId, parseShoppingList, serializeShoppingList, parseFeaturedOffers, serializeFeaturedOffers, publishProblems, pageItemCount, PAGE_COLUMNS, loadOffers, offerState, findSpecialPublications, checkSpecialMedia, specialMediaKey, specialMediaUrl, specialKeyFromUrl, QUANTITY_MAX, QUANTITY_MIN, FEATURED_TITLE_MAX, FEATURED_SUBTITLE_MAX, FEATURED_OFFER_NAME_MAX, FEATURED_NOTE_MAX, FEATURED_OFFERS_MAX, FEATURED_LAYOUTS, DEFAULT_FEATURED_LAYOUT, featuredLayoutWarning, homeCardWarning, LIST_SECTIONS, LIST_RANK_MAX, CARD_TITLE_MAX, CARD_NOTE_MAX, IMAGE_COLUMN, SPECIAL_LIMITS, detectCardImageKind, cardImageKind, type CardImageKind, type SpecialGroup, type FeaturedOffer, type ListSection, type SpecialImage } from './specials.ts';

import { enqueueManualOffer, validManualUrl, QUEUE_STATUS_LABELS } from './manual-queue.ts';

interface Env { CATALOG_DB: D1Database; CATEGORY_MEDIA?: R2Bucket }
export class SpecialValidationError extends Error {}
type Obj = Record<string, unknown>;
const object = (value: unknown): Obj => value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {};
function field(o: Obj, key: string, max: number, required = false): string {
  const v = o[key];
  if (v != null && typeof v !== 'string') throw new SpecialValidationError(`${key} deve ser texto.`);
  const s = String(v ?? '').trim();
  if ((required && !s) || s.length > max) throw new SpecialValidationError(`${key} deve ter ${required ? 'de 1 a ' : 'no máximo '}${max} caracteres.`);
  return s;
}
function image(o: Obj, key: string): string | null {
  const value = field(o, key, 500);
  if (!value) return null;
  if (!/^\/midia\/especiais\/[a-zA-Z0-9._-]+$/.test(value)) throw new SpecialValidationError(`${key} deve ser uma imagem existente em /midia/especiais/.`);
  return value;
}
const backgroundEnums: Record<string, readonly string[]> = { page_background_repeat:['no-repeat','repeat'], page_background_position_x:['left','center','right'], page_background_position_y:['top','center','bottom'], hero_content_background_style:['ruled','solid','fade'], hero_image_placement:['left','right','top','bottom'] };
function backgroundOption(key:string, value:unknown):string | null {
  if (value === '' || value === null) return null;
  if (typeof value !== 'string' || !backgroundEnums[key].includes(value)) throw new SpecialValidationError(`${key} deve ser um destes: ${backgroundEnums[key].join(', ')}.`);
  return value;
}
function backgroundColor(a:Obj):string | null {
  const color=field(a,'page_background_color',7);
  if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) throw new SpecialValidationError('page_background_color deve estar no formato #RRGGBB.');
  return color || null;
}
function offerSlug(input: unknown): string {
  if (typeof input !== 'string') throw new SpecialValidationError('Informe o slug ou a URL da publicação.');
  if (/^https?:\/\//i.test(input)) {
    let url: URL; try { url = new URL(input); } catch { throw new SpecialValidationError('URL da publicação inválida.'); }
    if (!['descontobom.com', 'www.descontobom.com'].includes(url.hostname.toLowerCase()) || url.protocol !== 'https:') throw new SpecialValidationError('A URL deve pertencer ao DescontoBom.');
  }
  const slug = parsePromotionSlug(input);
  if (!slug) throw new SpecialValidationError('Informe um slug ou uma URL /promocao/ válida.');
  return slug;
}
/** `quantity` do pedido: inteiro de 1 a 99. Ausente vale 1; qualquer outra coisa é recusada em vez de virar 1 em silêncio. */
function quantity(input: Obj): number {
  if (!Object.hasOwn(input, 'quantity') || input.quantity == null) return 1;
  const value = input.quantity;
  if (!Number.isInteger(value) || (value as number) < QUANTITY_MIN || (value as number) > QUANTITY_MAX) {
    throw new SpecialValidationError(`quantity deve ser um inteiro de ${QUANTITY_MIN} a ${QUANTITY_MAX}.`);
  }
  return value as number;
}

/* ------------------------------- campos da home /especiais (migração 0009) */

const SECTION_IDS = LIST_SECTIONS.map(section => section.id);
/** Enum conferido antes de qualquer gravação: valor estranho vira erro com as opções, nunca um padrão em silêncio. */
function homeSection(value: unknown): ListSection {
  if (typeof value !== 'string' || !(SECTION_IDS as readonly string[]).includes(value)) {
    throw new SpecialValidationError(`Nada foi gravado. list_section deve ser um destes: ${LIST_SECTIONS.map(section => `${section.id} (${section.label})`).join(', ')}.`);
  }
  return value as ListSection;
}
/** 1 é o destaque de "Em alta agora"; null tira a página do bloco. */
function homeRank(value: unknown): number | null {
  if (value === null) return null;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > LIST_RANK_MAX) {
    throw new SpecialValidationError(`Nada foi gravado. list_rank deve ser 1 (destaque), 2 ou ${LIST_RANK_MAX}, ou null para tirar de "Em alta agora".`);
  }
  return value as number;
}
function homeListed(value: unknown): number {
  if (value !== 0 && value !== 1) throw new SpecialValidationError('Nada foi gravado. listed deve ser 1 (a página aparece em /especiais) ou 0 (fica fora da lista, mas continua no ar).');
  return value;
}

type Offer = { product_id: string; name: string; slug: string };
const lookupOffer = (db: D1Database, slug: string) =>
  db.prepare('SELECT cl.product_id,p.name,cl.slug FROM catalog_latest cl JOIN products p ON p.id=cl.product_id JOIN publishings pb ON pb.id=cl.publishing_id WHERE cl.slug=? AND p.deleted_at IS NULL AND pb.deleted_at IS NULL').bind(slug).first<Offer>();
async function findOffer(db: D1Database, input: unknown): Promise<Offer> {
  const slug = offerSlug(input);
  const offer = await lookupOffer(db, slug);
  if (!offer) throw new SpecialValidationError(`Publicação não encontrada: ${slug}.`);
  return offer;
}
export async function createSpecial(env: Env, input: unknown): Promise<Obj> {
  const a=object(input), title=field(a,'title',120,true), description=field(a,'description',600,true);
  const rawSlug=field(a,'slug',80), slug=normalizeSlug(rawSlug || title);
  if (!isValidSlug(slug)) throw new SpecialValidationError('Não foi possível gerar um slug válido.');
  if (rawSlug && rawSlug !== slug) throw new SpecialValidationError('O slug deve conter apenas letras minúsculas, números e hífens.');
  const bg=field(a,'background_color',7);
  if (bg && !/^#[0-9a-fA-F]{6}$/.test(bg)) throw new SpecialValidationError('background_color deve estar no formato #RRGGBB.');
  const pageBg=backgroundColor(a), pageBgImage=image(a,'page_background_image_url');
  const heroBg=field(a,'hero_content_background_color',7), heroBgImage=image(a,'hero_content_background_image_url');
  if (heroBg && !/^#[0-9a-fA-F]{6}$/.test(heroBg)) throw new SpecialValidationError('hero_content_background_color deve estar no formato #RRGGBB.');
  const heroStyle=Object.hasOwn(a,'hero_content_background_style')?backgroundOption('hero_content_background_style',a.hero_content_background_style):null;
  const heroPlacement=Object.hasOwn(a,'hero_image_placement')?backgroundOption('hero_image_placement',a.hero_image_placement):null;
  const repeat=Object.hasOwn(a,'page_background_repeat')?backgroundOption('page_background_repeat',a.page_background_repeat):null;
  const positionX=Object.hasOwn(a,'page_background_position_x')?backgroundOption('page_background_position_x',a.page_background_position_x):null;
  const positionY=Object.hasOwn(a,'page_background_position_y')?backgroundOption('page_background_position_y',a.page_background_position_y):null;
  if (a.publish != null && typeof a.publish !== 'boolean') throw new SpecialValidationError('publish deve ser verdadeiro ou falso.');
  const groupsRaw = a.groups;
  if (!Array.isArray(groupsRaw) || groupsRaw.length < 1 || groupsRaw.length > 20) throw new SpecialValidationError('Informe de 1 a 20 grupos.');
  const used=new Set<string>(), groups:SpecialGroup[]=[];
  let total=0;
  for (const value of groupsRaw) {
    const g=object(value), name=field(g,'name',80,true);
    if (!Array.isArray(g.items) || g.items.length > 100) throw new SpecialValidationError('Cada grupo deve ter uma lista de até 100 itens.');
    const items:SpecialGroup['items']=[];
    for (const raw of g.items) {
      if (++total > 100) throw new SpecialValidationError('A página aceita até 100 itens por chamada.');
      const item=object(raw), itemName=field(item,'name',120,true), itemDescription=field(item,'description',300);
      const offer=item.publication ? await findOffer(env.CATALOG_DB,item.publication) : null;
      items.push({id:newId('i',used),name:itemName,description:itemDescription,product_id:offer?.product_id ?? null,quantity:quantity(item)});
    }
    groups.push({id:newId('g',used),name,items});
  }
  const publish=a.publish===true, problems=publishProblems({title,slug,description,items:total});
  if (publish && problems.length) throw new SpecialValidationError(problems.join(' '));
  const label=field(a,'label',40), notice=field(a,'notice',300), alt=field(a,'hero_image_alt',160), seoTitle=field(a,'seo_title',70), seoDesc=field(a,'seo_description',200), ogTitle=field(a,'og_title',90), ogDesc=field(a,'og_description',200), hero=image(a,'hero_image_url'), ogImage=image(a,'og_image_url'), note=field(a,'note',500);
  // Home /especiais: omitidos, a página entra em "Por tema", listada e fora de "Em alta agora".
  const section=Object.hasOwn(a,'list_section')?homeSection(a.list_section):null, rank=Object.hasOwn(a,'list_rank')?homeRank(a.list_rank):null;
  const cardTitle=field(a,'card_title',CARD_TITLE_MAX), cardNote=field(a,'card_note',CARD_NOTE_MAX), listed=Object.hasOwn(a,'listed')?homeListed(a.listed):1;
  const token=crypto.randomUUID(), now=new Date().toISOString(), status=publish?'published':'draft';
  if (await env.CATALOG_DB.prepare('SELECT 1 FROM special_pages WHERE slug=?').bind(slug).first()) throw new SpecialValidationError('Já existe uma página especial com este slug.');
  const config=serializeShoppingList({note,groups});
  await env.CATALOG_DB.batch([
    env.CATALOG_DB.prepare('INSERT INTO special_pages(slug,status,label,title,description,notice,hero_image_url,hero_image_alt,background_color,seo_title,seo_description,og_title,og_description,og_image,preview_token,published_at,created_at,updated_at,list_section,list_rank,card_title,card_note,listed,page_background_color,page_background_image_url,page_background_repeat,page_background_position_x,page_background_position_y,hero_content_background_color,hero_content_background_image_url,hero_content_background_style,hero_image_placement) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(slug,status,label||null,title,description,notice||null,hero,alt||null,bg||null,seoTitle||null,seoDesc||null,ogTitle||null,ogDesc||null,ogImage,token,publish?now:null,now,now,section,rank,cardTitle||null,cardNote||null,listed,pageBg,pageBgImage,repeat,positionX,positionY,heroBg||null,heroBgImage,heroStyle,heroPlacement),
    env.CATALOG_DB.prepare("INSERT INTO special_components(page_id,type,position,config,created_at,updated_at) SELECT id,'shopping_list',0,?,?,? FROM special_pages WHERE slug=? AND preview_token=?").bind(config,now,now,slug,token),
  ]);
  const page=await env.CATALOG_DB.prepare('SELECT id FROM special_pages WHERE slug=? AND preview_token=?').bind(slug,token).first<{id:number}>();
  if (!page) throw new SpecialValidationError('Página criada, mas não foi possível recuperar seu identificador.');
  // Nasceu publicada e listada com o card pela metade: o mesmo aviso do editor, sem desfazer nada.
  // A imagem do card não entra na criação: ela sobe depois, por enviar_imagem_especial com kind "card".
  const cardWarning=publish?homeCardWarning({listed,list_section:section,card_title:cardTitle||null,card_image_url:null}):'';
  return {page_id:page.id,slug,status,list_section:section,list_rank:rank,card_title:cardTitle||null,card_note:cardNote||null,listed,editor_url:`https://manager.descontobom.com/especiais/${page.id}`,url:`https://descontobom.com/especiais/${slug}`,preview_url:publish?null:`https://descontobom.com/especiais/${slug}?previa=${encodeURIComponent(token)}`,groups:groups.map(g=>({id:g.id,name:g.name,items:g.items.length})),...(cardWarning?{warning:cardWarning}:{})};
}
export async function addSpecialOffer(env: Env, input: unknown): Promise<Obj> {
  const a=object(input), pageId=Number(a.page_id);
  if (!Number.isSafeInteger(pageId) || pageId<1) throw new SpecialValidationError('page_id deve ser um identificador válido.');
  const groupName=field(a,'group_name',80,true), customName=field(a,'name',120), description=field(a,'description',300);
  const offer=await findOffer(env.CATALOG_DB,a.publication);
  const times=quantity(a);
  const page=await env.CATALOG_DB.prepare('SELECT id,slug,status FROM special_pages WHERE id=?').bind(pageId).first<{id:number;slug:string;status:string}>();
  if (!page) throw new SpecialValidationError('Página especial não encontrada.');
  const component=await env.CATALOG_DB.prepare("SELECT id,config FROM special_components WHERE page_id=? AND type='shopping_list' ORDER BY position,id LIMIT 1").bind(pageId).first<{id:number;config:string}>();
  if (!component) throw new SpecialValidationError('A página não possui um componente de lista de compras; esta ferramenta só adiciona itens a listas de compras.');
  const config=parseShoppingList(component.config), taken=new Set(config.groups.flatMap(g=>[g.id,...g.items.map(i=>i.id)]));
  let group=config.groups.find(g=>g.name.toLocaleLowerCase('pt-BR')===groupName.toLocaleLowerCase('pt-BR'));
  if (!group) { group={id:newId('g',taken),name:groupName,items:[]}; config.groups.push(group); }
  const existing=group.items.find(i=>i.product_id===offer.product_id);
  if (existing) return {page_id:page.id,group_id:group.id,item_id:existing.id,product_id:offer.product_id,already_present:true};
  const item={id:newId('i',taken),name:customName || offer.name.slice(0,120),description,product_id:offer.product_id,quantity:times};
  group.items.push(item);
  const now=new Date().toISOString();
  const results=await env.CATALOG_DB.batch([
    env.CATALOG_DB.prepare('UPDATE special_components SET config=?,updated_at=? WHERE id=? AND page_id=? AND config=?').bind(serializeShoppingList(config),now,component.id,page.id,component.config),
    env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=?').bind(now,page.id),
  ]);
  if (!results[0].meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Leia o estado atual e tente novamente.');
  return {page_id:page.id,group_id:group.id,item_id:item.id,product_id:offer.product_id,already_present:false,editor_url:`https://manager.descontobom.com/especiais/${page.id}`,url:`https://descontobom.com/especiais/${page.slug}`,status:page.status};
}

// As ferramentas abaixo compartilham o modelo e as validações do editor de especiais.
type Page = import('./specials.ts').PageRow;
type Component = import('./specials.ts').ComponentRow;
async function getPage(env:Env, input:Obj):Promise<Page> {
  const hasId=input.page_id !== undefined && input.page_id !== null;
  const slug=field(input,'slug',80);
  if(hasId && slug) throw new SpecialValidationError('Informe page_id ou slug, não os dois.');
  const id=Number(input.page_id);
  if(hasId && (!Number.isSafeInteger(id)||id<1)) throw new SpecialValidationError('page_id deve ser um identificador válido.');
  const page=hasId ? await env.CATALOG_DB.prepare(`SELECT ${PAGE_COLUMNS} FROM special_pages WHERE id=?`).bind(id).first<Page>() : slug ? await env.CATALOG_DB.prepare(`SELECT ${PAGE_COLUMNS} FROM special_pages WHERE slug=?`).bind(slug).first<Page>() : null;
  if(!page) throw new SpecialValidationError('Página especial não encontrada.');
  return page;
}
async function components(env:Env,pageId:number):Promise<Component[]> {
  return (await env.CATALOG_DB.prepare('SELECT id,page_id,type,position,config FROM special_components WHERE page_id=? ORDER BY position,id').bind(pageId).all<Component>()).results;
}
function nextUpdatedAt(old:string):string { const previous=Date.parse(old); return new Date(Math.max(Date.now(),Number.isFinite(previous)?previous+1:0)).toISOString(); }
function pageLinks(page:Page) { return {editor_url:`https://manager.descontobom.com/especiais/${page.id}`,preview_url:page.status==='draft'?`https://descontobom.com/especiais/${encodeURIComponent(page.slug)}?previa=${encodeURIComponent(page.preview_token)}`:null}; }
export async function getSpecial(env:Env,input:unknown):Promise<Obj> {
  const a=object(input);
  if(a.page_id == null && !field(a,'slug',80)) {
    const pages=await env.CATALOG_DB.prepare('SELECT id,title,slug,status,updated_at FROM special_pages ORDER BY updated_at DESC,id DESC').all<{id:number;title:string;slug:string;status:string;updated_at:string}>();
    const rows=await env.CATALOG_DB.prepare("SELECT page_id,config FROM special_components WHERE type='shopping_list'").all<{page_id:number;config:string}>();
    const totals=new Map<number,number>();
    for(const row of rows.results) totals.set(row.page_id,(totals.get(row.page_id)||0)+parseShoppingList(row.config).groups.reduce((n,g)=>n+g.items.length,0));
    return {pages:pages.results.map(p=>({...p,total_items:totals.get(p.id)||0}))};
  }
  const page=await getPage(env,a), rows=await components(env,page.id);
  const lists=rows.filter(r=>r.type==='shopping_list').map(r=>({component_id:r.id,position:r.position,...parseShoppingList(r.config)}));
  const showcases=rows.filter(r=>r.type==='featured_offers').map(r=>({component_id:r.id,position:r.position,...parseFeaturedOffers(r.config)}));
  const offers=await loadOffers(env,[...lists.flatMap(l=>l.groups.flatMap(g=>g.items.map(i=>i.product_id||''))),...showcases.flatMap(s=>s.offers.map(o=>o.product_id))]);
  const publication=(productId:string|null)=>{
    const offer=productId?offers.get(productId):null;
    return offer?{product_id:offer.product_id,slug:offer.slug,name:offer.name,store:offer.store_name,price:offer.price,state:offerState(offer),publish_on:offer.publish_on||null,url:`https://descontobom.com/promocao/${encodeURIComponent(offer.slug)}`}:productId?{product_id:productId,state:'unavailable'}:null;
  };
  const listsWithOffers=lists.map(l=>({...l,groups:l.groups.map(g=>({...g,items:g.items.map(i=>({...i,publication:publication(i.product_id)}))}))}));
  // `components` traz todos os componentes da página, na ordem; `note` e `groups` seguem sendo os da lista de compras.
  const all=rows.map(row=>{
    const list=listsWithOffers.find(l=>l.component_id===row.id);
    if(list) return {type:row.type,...list};
    const showcase=showcases.find(s=>s.component_id===row.id);
    if(showcase) return {type:row.type,...showcase,offers:showcase.offers.map(o=>({...o,publication:publication(o.product_id)}))};
    // Ofertas dinâmicas: devolve a config como está gravada, sem consultar o catálogo — quem quiser
    // ver o que entraria agora usa salvar_ofertas_dinamicas_pagina_especial, que devolve a prévia.
    if(row.type==='dynamic_offers') {
      const config=parseDynamic(row.config);
      return {component_id:row.id,position:row.position,type:row.type,...config,filter_description:describeDynamicFilter(config.filter)};
    }
    return {component_id:row.id,position:row.position,type:row.type};
  });
  return {...page,...pageLinks(page),note:listsWithOffers[0]?.note||'',groups:listsWithOffers.flatMap(l=>l.groups.map(g=>({...g,component_id:l.component_id}))),components:all};
}

/**
 * Cria ou edita uma vitrine de ofertas selecionadas. Sem component_id cria (title e offers são
 * obrigatórios); com component_id edita a vitrine existente, e o campo que não vier fica como está
 * — `{page_id, component_id, layout}` troca só a diagramação. `subtitle: ""` limpa o subtítulo, e
 * `offers`, quando vem, substitui a lista inteira.
 */
export async function saveFeaturedOffers(env:Env,input:unknown):Promise<Obj> {
  const a=object(input);
  if(a.page_id==null) throw new SpecialValidationError('page_id é obrigatório.');
  const page=await getPage(env,{page_id:a.page_id});
  if(a.expected_updated_at!==undefined && (typeof a.expected_updated_at!=='string' || a.expected_updated_at!==page.updated_at)) throw new SpecialValidationError('A página foi alterada desde expected_updated_at. Consulte-a novamente antes de salvar.');

  // O componente vem primeiro: é ele que diz se isto é uma criação (tudo obrigatório) ou uma edição.
  const rows=await components(env,page.id);
  let current:Component|null=null;
  if(a.component_id!=null) {
    const componentId=Number(a.component_id);
    if(!Number.isSafeInteger(componentId) || componentId<1) throw new SpecialValidationError('component_id deve ser um identificador válido.');
    const found=await env.CATALOG_DB.prepare('SELECT id,page_id,type,position,config FROM special_components WHERE id=?').bind(componentId).first<Component>();
    if(!found) throw new SpecialValidationError(`Componente ${componentId} não encontrado.`);
    if(found.page_id!==page.id) throw new SpecialValidationError(`O componente ${componentId} pertence à página ${found.page_id}, não à página ${page.id}.`);
    if(found.type!=='featured_offers') throw new SpecialValidationError(`O componente ${componentId} é do tipo "${found.type}"; esta ferramenta só edita componentes de ofertas selecionadas.`);
    current=found;
  }
  const previous=current?parseFeaturedOffers(current.config):null;

  const title=Object.hasOwn(a,'title') || !previous ? field(a,'title',FEATURED_TITLE_MAX,true) : previous.title;
  const subtitle=Object.hasOwn(a,'subtitle') || !previous ? field(a,'subtitle',FEATURED_SUBTITLE_MAX) : previous.subtitle;
  // Diagramação desconhecida é recusada em vez de virar "cards" em silêncio: quem pediu "carrossel"
  // merece saber que ele não existe. Omitida mantém a atual, e numa vitrine nova vale "cards".
  let layout=previous?previous.layout:DEFAULT_FEATURED_LAYOUT;
  if(a.layout!==undefined) {
    const asked=FEATURED_LAYOUTS.find(option=>option.id===a.layout);
    if(!asked) throw new SpecialValidationError(`Nada foi gravado. layout deve ser um destes: ${FEATURED_LAYOUTS.map(option=>option.id).join(', ')}.`);
    layout=asked.id;
  }

  const keepOffers=previous && a.offers===undefined;
  if(!keepOffers) {
    if(!Array.isArray(a.offers) || !a.offers.length) throw new SpecialValidationError(`Informe de 1 a ${FEATURED_OFFERS_MAX} ofertas.`);
    if(a.offers.length>FEATURED_OFFERS_MAX) throw new SpecialValidationError(`A vitrine aceita no máximo ${FEATURED_OFFERS_MAX} ofertas; vieram ${a.offers.length}.`);
  }

  // Todas as publicações são conferidas antes de qualquer gravação: um slug errado não deixa a vitrine pela metade.
  const wanted:{product_id:string;name:string;note:string}[]=[], missing:string[]=[];
  for(const raw of keepOffers?[]:(a.offers as unknown[])) {
    const o=object(raw), name=field(o,'name',FEATURED_OFFER_NAME_MAX), note=field(o,'note',FEATURED_NOTE_MAX);
    let slug=''; try { slug=offerSlug(o.publication); } catch { slug=''; }
    const found=slug?await lookupOffer(env.CATALOG_DB,slug):null;
    if(!found) { missing.push(slug || (typeof o.publication==='string' && o.publication.trim() ? o.publication.trim().slice(0,120) : '(publicação vazia)')); continue; }
    wanted.push({product_id:String(found.product_id),name,note});
  }
  if(missing.length) throw new SpecialValidationError(`Nada foi gravado. ${missing.length===1?'Publicação não encontrada':'Publicações não encontradas'}: ${missing.join(', ')}.`);
  const repeated=[...new Set(wanted.filter((o,i)=>wanted.findIndex(x=>x.product_id===o.product_id)!==i).map(o=>o.product_id))];
  if(repeated.length) throw new SpecialValidationError(`Nada foi gravado. A mesma publicação aparece mais de uma vez na vitrine: ${repeated.join(', ')}.`);
  const others=rows.filter(row=>row.id!==current?.id);
  let position:number|null=null;
  if(a.position!=null) {
    if(!Number.isInteger(a.position) || (a.position as number)<0 || (a.position as number)>others.length) throw new SpecialValidationError(`position deve ser um inteiro de 0 a ${others.length}.`);
    position=a.position as number;
  }
  const at=position ?? (current?Math.max(0,rows.findIndex(row=>row.id===current!.id)):others.length);

  // Ids preservados pelo product_id: reordenar, renomear ou trocar o motivo não muda a identidade da oferta.
  const byProduct=new Map((previous?.offers||[]).map(o=>[o.product_id,o.id]));
  const taken=new Set((previous?.offers||[]).map(o=>o.id));
  const offers:FeaturedOffer[]=keepOffers
    ? previous!.offers
    : wanted.map(o=>({id:byProduct.get(o.product_id) ?? newId('o',taken),product_id:o.product_id,name:o.name,note:o.note}));
  const config=serializeFeaturedOffers({title,subtitle,layout,offers});

  // Toda gravação depende de a página continuar na versão lida: nada se aplica se outra edição entrou no meio.
  const now=nextUpdatedAt(page.updated_at), fresh='EXISTS(SELECT 1 FROM special_pages WHERE id=? AND updated_at=?)';
  const statements=others.map((row,index)=>({row,target:index<at?index:index+1}))
    .filter(({row,target})=>row.position!==target)
    .map(({row,target})=>env.CATALOG_DB.prepare(`UPDATE special_components SET position=?,updated_at=? WHERE id=? AND page_id=? AND ${fresh}`).bind(target,now,row.id,page.id,page.id,page.updated_at));
  const writeIndex=statements.length;
  statements.push(current
    ? env.CATALOG_DB.prepare(`UPDATE special_components SET config=?,position=?,updated_at=? WHERE id=? AND page_id=? AND config=? AND ${fresh}`).bind(config,at,now,current.id,page.id,current.config,page.id,page.updated_at)
    : env.CATALOG_DB.prepare("INSERT INTO special_components(page_id,type,position,config,created_at,updated_at) SELECT id,'featured_offers',?,?,?,? FROM special_pages WHERE id=? AND updated_at=?").bind(at,config,now,now,page.id,page.updated_at));
  statements.push(env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=? AND updated_at=?').bind(now,page.id,page.updated_at));
  const results=await env.CATALOG_DB.batch(statements);
  if(!results[writeIndex].meta.changes || !results[results.length-1].meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a novamente antes de salvar.');
  const componentId=current?current.id:Number(results[writeIndex].meta.last_row_id);

  const catalog=await loadOffers(env,offers.map(o=>o.product_id));
  const warning=featuredLayoutWarning(layout,offers.length);
  return {page_id:page.id,component_id:componentId,position:at,type:'featured_offers',title,subtitle,layout,created:!current,updated_at:now,
    ...(warning?{warning}:{warning:null}),
    offers:offers.map(o=>{
      const offer=catalog.get(o.product_id);
      return {id:o.id,product_id:o.product_id,name:o.name,note:o.note,
        publication:offer?{slug:offer.slug,name:offer.name,store:offer.store_name,price:offer.price,state:offerState(offer),url:`https://descontobom.com/promocao/${encodeURIComponent(offer.slug)}`}:null};
    }),
    ...pageLinks(page)};
}
/* ------------------------------------------------ ofertas dinâmicas */

/** Campo de texto que, vindo vazio, **limpa** aquele pedaço do filtro; ausente, mantém. */
const patchText = (a: Obj, key: string, current: string, max: number) => (Object.hasOwn(a, key) ? field(a, key, max) : current);

/**
 * Cria ou edita um componente "Ofertas dinâmicas". Sem component_id cria (title e ao menos um
 * filtro são obrigatórios); com component_id edita, e o campo que não vier fica como está —
 * `term: ""`, `tags: []` e `category: ""` limpam aquele filtro, e ficar sem nenhum é recusado.
 */
export async function saveDynamicOffers(env:Env,input:unknown):Promise<Obj> {
  const a=object(input);
  if(a.page_id==null) throw new SpecialValidationError('page_id é obrigatório.');
  const page=await getPage(env,{page_id:a.page_id});
  if(a.expected_updated_at!==undefined && (typeof a.expected_updated_at!=='string' || a.expected_updated_at!==page.updated_at)) throw new SpecialValidationError('A página foi alterada desde expected_updated_at. Consulte-a novamente antes de salvar.');

  const rows=await components(env,page.id);
  let current:Component|null=null;
  if(a.component_id!=null) {
    const componentId=Number(a.component_id);
    if(!Number.isSafeInteger(componentId) || componentId<1) throw new SpecialValidationError('component_id deve ser um identificador válido.');
    const found=await env.CATALOG_DB.prepare('SELECT id,page_id,type,position,config FROM special_components WHERE id=?').bind(componentId).first<Component>();
    if(!found) throw new SpecialValidationError(`Componente ${componentId} não encontrado.`);
    if(found.page_id!==page.id) throw new SpecialValidationError(`O componente ${componentId} pertence à página ${found.page_id}, não à página ${page.id}.`);
    if(found.type!=='dynamic_offers') throw new SpecialValidationError(`O componente ${componentId} é do tipo "${found.type}"; esta ferramenta só edita componentes de ofertas dinâmicas.`);
    current=found;
  }
  const previous=current?parseDynamic(current.config):(COMPONENT_KINDS.dynamic_offers.blank() as DynamicOffersConfig);

  const layout=a.layout===undefined?previous.layout:(()=>{
    const asked=FEATURED_LAYOUTS.find(option=>option.id===a.layout);
    if(!asked) throw new SpecialValidationError(`Nada foi gravado. layout deve ser um destes: ${FEATURED_LAYOUTS.map(option=>option.id).join(', ')}.`);
    return asked.id;
  })();
  if(a.sort!==undefined && !DYNAMIC_SORTS.some(option=>option.id===a.sort)) throw new SpecialValidationError(`Nada foi gravado. sort deve ser um destes: ${DYNAMIC_SORTS.map(option=>option.id).join(', ')}.`);
  if(a.tags_mode!==undefined && !DYNAMIC_TAGS_MODES.some(option=>option.id===a.tags_mode)) throw new SpecialValidationError('Nada foi gravado. tags_mode deve ser any ou all.');
  if(a.limit!==undefined && (!Number.isInteger(a.limit) || (a.limit as number)<1 || (a.limit as number)>MAX_DYNAMIC_LIMIT)) throw new SpecialValidationError(`Nada foi gravado. limit deve ser um inteiro de 1 a ${MAX_DYNAMIC_LIMIT}.`);
  if(a.tags!==undefined && (!Array.isArray(a.tags) || a.tags.length>MAX_DYNAMIC_TAGS || a.tags.some(tag=>typeof tag!=='string'))) throw new SpecialValidationError(`Nada foi gravado. tags deve ser uma lista de até ${MAX_DYNAMIC_TAGS} slugs.`);

  // O mesmo leitor do editor: um formato só para a tela e para o assistente.
  const values:Record<string,string>={
    title:patchText(a,'title',previous.title,FEATURED_TITLE_MAX),
    subtitle:patchText(a,'subtitle',previous.subtitle,FEATURED_SUBTITLE_MAX),
    term:patchText(a,'term',previous.filter.term,120),
    tags:(a.tags===undefined?previous.filter.tags:(a.tags as string[]).map(tag=>tag.trim().toLowerCase())).join(','),
    tags_mode:a.tags_mode===undefined?previous.filter.tags_mode:String(a.tags_mode),
    category:patchText(a,'category',previous.filter.category,80).toLowerCase(),
    sort:a.sort===undefined?previous.sort:String(a.sort),
    limit:String(a.limit===undefined?previous.limit:a.limit),
    layout,
  };
  const config=readDynamicFields(previous,values);
  if('error' in config) throw new SpecialValidationError(`Nada foi gravado. ${config.error}`);
  const resolved=await resolveDynamicFilter(env,config.filter);
  if('error' in resolved) throw new SpecialValidationError(`Nada foi gravado. ${resolved.error}`);

  const others=rows.filter(row=>row.id!==current?.id);
  let position:number|null=null;
  if(a.position!=null) {
    if(!Number.isInteger(a.position) || (a.position as number)<0 || (a.position as number)>others.length) throw new SpecialValidationError(`position deve ser um inteiro de 0 a ${others.length}.`);
    position=a.position as number;
  }
  const at=position ?? (current?Math.max(0,rows.findIndex(row=>row.id===current!.id)):others.length);
  const serialized=serializeDynamicOffers(config);

  const now=nextUpdatedAt(page.updated_at), fresh='EXISTS(SELECT 1 FROM special_pages WHERE id=? AND updated_at=?)';
  const statements=others.map((row,index)=>({row,target:index<at?index:index+1}))
    .filter(({row,target})=>row.position!==target)
    .map(({row,target})=>env.CATALOG_DB.prepare(`UPDATE special_components SET position=?,updated_at=? WHERE id=? AND page_id=? AND ${fresh}`).bind(target,now,row.id,page.id,page.id,page.updated_at));
  const writeIndex=statements.length;
  statements.push(current
    ? env.CATALOG_DB.prepare(`UPDATE special_components SET config=?,position=?,updated_at=? WHERE id=? AND page_id=? AND config=? AND ${fresh}`).bind(serialized,at,now,current.id,page.id,current.config,page.id,page.updated_at)
    : env.CATALOG_DB.prepare("INSERT INTO special_components(page_id,type,position,config,created_at,updated_at) SELECT id,'dynamic_offers',?,?,?,? FROM special_pages WHERE id=? AND updated_at=?").bind(at,serialized,now,now,page.id,page.updated_at));
  statements.push(env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=? AND updated_at=?').bind(now,page.id,page.updated_at));
  const results=await env.CATALOG_DB.batch(statements);
  if(!results[writeIndex].meta.changes || !results[results.length-1].meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a novamente antes de salvar.');
  const componentId=current?current.id:Number(results[writeIndex].meta.last_row_id);

  // As ofertas que entrariam agora, sem descontar as que outro componente da página já mostra.
  const nowDate=new Date();
  const preview=await searchDynamicOffers(env,config,resolved.resolved,nowDate);
  const warnings=[featuredLayoutWarning(config.layout as typeof FEATURED_LAYOUTS[number]['id'],config.limit),dynamicCostWarning(config,resolved.resolved)];
  if(!preview.length) warnings.push('Nenhuma oferta atende a este filtro agora: o componente fica fora do site enquanto estiver vazio.');
  return {page_id:page.id,component_id:componentId,position:at,type:'dynamic_offers',created:!current,updated_at:now,
    ...config,filter_description:describeDynamicFilter(config.filter),
    warning:warnings.filter(Boolean).join(' ') || null,
    offers:preview.map(row=>({product_id:String(row.product_id),name:row.name,slug:row.slug,store:row.store_name,price:row.price,state:offerState(row,nowDate),url:`https://descontobom.com/promocao/${encodeURIComponent(row.slug)}`})),
    ...pageLinks(page)};
}

/** Tags e categorias por nome ou slug: é assim que o assistente descobre os slugs certos. */
export async function findTaxonomy(env:Env,input:unknown):Promise<Obj> {
  const a=object(input);
  const q=field(a,'q',80);
  const type=a.type===undefined?'both':a.type;
  if(type!=='tag' && type!=='category' && type!=='both') throw new SpecialValidationError('type deve ser tag, category ou both.');
  const limit=a.limit===undefined?20:a.limit;
  if(!Number.isInteger(limit) || (limit as number)<1 || (limit as number)>20) throw new SpecialValidationError('limit deve ser um número de 1 a 20.');
  return {results:await searchTaxonomy(env,q,type,limit as number)};
}

/** O que há dentro de um componente, para a mensagem de confirmação e para a resposta. */
function describeComponent(row:Component):{label:string;content:number|null;noun:[string,string];extra:Obj} {
  if(row.type==='shopping_list') {
    const list=parseShoppingList(row.config), items=list.groups.reduce((n,g)=>n+g.items.length,0);
    return {label:'lista de compras',content:items,noun:['item','itens'],extra:{groups:list.groups.length,items}};
  }
  if(row.type==='featured_offers') {
    const showcase=parseFeaturedOffers(row.config);
    return {label:`vitrine "${showcase.title||'sem título'}"`,content:showcase.offers.length,noun:['oferta','ofertas'],extra:{title:showcase.title,offers:showcase.offers.length}};
  }
  if(row.type==='dynamic_offers') {
    const config=parseDynamic(row.config);
    // Não tem itens próprios, mas guarda configuração: remover é definitivo, então exige force.
    return {label:`ofertas dinâmicas "${config.title||'sem título'}" (${describeDynamicFilter(config.filter)})`,content:null,noun:['filtro','filtros'],
      extra:{title:config.title,layout:config.layout,limit:config.limit,sort:config.sort,filter:config.filter}};
  }
  // Tipo que esta versão não conhece: não dá para contar o conteúdo, então ele conta como "tem conteúdo".
  return {label:`componente "${row.type}"`,content:null,noun:['item','itens'],extra:{}};
}

/**
 * Remove um componente inteiro da página e renumera os que sobraram. Não existe lixeira: o que o
 * componente guardava se perde, por isso um componente com conteúdo só sai com `force`.
 */
export async function removeSpecialComponent(env:Env,input:unknown):Promise<Obj> {
  const a=object(input);
  if(a.page_id==null) throw new SpecialValidationError('page_id é obrigatório.');
  const page=await getPage(env,{page_id:a.page_id});
  if(a.expected_updated_at!==undefined && (typeof a.expected_updated_at!=='string' || a.expected_updated_at!==page.updated_at)) throw new SpecialValidationError('A página foi alterada desde expected_updated_at. Consulte-a novamente antes de remover.');
  const componentId=Number(a.component_id);
  if(a.component_id==null || !Number.isSafeInteger(componentId) || componentId<1) throw new SpecialValidationError('component_id deve ser um identificador válido.');

  const rows=await components(env,page.id);
  const current=rows.find(row=>row.id===componentId);
  if(!current) {
    const elsewhere=await env.CATALOG_DB.prepare('SELECT page_id FROM special_components WHERE id=?').bind(componentId).first<{page_id:number}>();
    throw new SpecialValidationError(elsewhere?`O componente ${componentId} pertence à página ${elsewhere.page_id}, não à página ${page.id}.`:`Componente ${componentId} não encontrado.`);
  }
  const described=describeComponent(current);
  if(described.content!==0 && a.force!==true) {
    const what=described.content===null
      ? (current.type==='dynamic_offers' ? 'um filtro configurado' : 'conteúdo que esta versão não sabe ler')
      : `${described.content} ${described.noun[described.content===1?0:1]}`;
    throw new SpecialValidationError(`Nada foi removido. O componente ${componentId} (${described.label}) ainda tem ${what}, e remover é definitivo. Repita com force=true para remover mesmo assim.`);
  }

  // Guardado pelo updated_at da página: se outra edição entrou no meio, nenhuma instrução do lote pega.
  const now=nextUpdatedAt(page.updated_at), fresh='EXISTS(SELECT 1 FROM special_pages WHERE id=? AND updated_at=?)';
  const remaining=rows.filter(row=>row.id!==current.id);
  const statements=[env.CATALOG_DB.prepare(`DELETE FROM special_components WHERE id=? AND page_id=? AND ${fresh}`).bind(current.id,page.id,page.id,page.updated_at)];
  remaining.forEach((row,index)=>{ if(row.position!==index) statements.push(env.CATALOG_DB.prepare(`UPDATE special_components SET position=?,updated_at=? WHERE id=? AND page_id=? AND ${fresh}`).bind(index,now,row.id,page.id,page.id,page.updated_at)); });
  statements.push(env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=? AND updated_at=?').bind(now,page.id,page.updated_at));
  const results=await env.CATALOG_DB.batch(statements);
  if(!results[0].meta.changes || !results[results.length-1].meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a novamente antes de remover.');

  const left=remaining.map((row,index)=>({component_id:row.id,type:row.type,position:index,...describeComponent(row).extra}));
  // Uma página publicada que ficou sem item nenhum continua no ar, só que vazia: o aviso vai na resposta.
  const empty=page.status==='published' && !remaining.some(row=>describeComponent(row).content!==0);
  return {page_id:page.id,removed:{component_id:current.id,type:current.type,position:current.position,...described.extra},
    components:left,updated_at:now,
    warning:empty?'A página está publicada e ficou sem nenhum item ou oferta.':null,
    ...pageLinks(page)};
}

/**
 * Põe a página no ar ou tira dela. Publicar confere o mesmo que o editor confere (título, endereço,
 * descrição e ao menos um item ou oferta) e recusa, sem gravar, quando falta alguma coisa.
 * `published_at` guarda a **primeira** publicação: voltar para rascunho e publicar de novo não muda.
 * Pedir o status que a página já tem não grava nada e devolve `changed: false`.
 */
export async function publishSpecialPage(env:Env,input:unknown):Promise<Obj> {
  const a=object(input);
  if(a.status!=='published' && a.status!=='draft') throw new SpecialValidationError('status deve ser published ou draft.');
  const page=await getPage(env,a);
  if(a.expected_updated_at!==undefined && (typeof a.expected_updated_at!=='string' || a.expected_updated_at!==page.updated_at)) throw new SpecialValidationError('A página foi alterada desde expected_updated_at. Consulte-a novamente antes de publicar.');
  const rows=await components(env,page.id);
  const items=pageItemCount(rows);

  // Mesmo aviso do editor: o card da home incompleto não impede a publicação, só é informado.
  const cardWarning=homeCardWarning(page);
  const links=(status:string,updatedAt:string,publishedAt:string|null)=>({
    page_id:page.id,slug:page.slug,status,items,published_at:publishedAt,updated_at:updatedAt,
    url:status==='published'?`https://descontobom.com/especiais/${encodeURIComponent(page.slug)}`:null,
    preview_url:status==='published'?null:`https://descontobom.com/especiais/${encodeURIComponent(page.slug)}?previa=${encodeURIComponent(page.preview_token)}`,
    editor_url:`https://manager.descontobom.com/especiais/${page.id}`,
    ...(status==='published' && cardWarning?{warning:cardWarning}:{})});

  if(page.status===a.status) return {...links(page.status,page.updated_at,page.published_at),changed:false};

  if(a.status==='published') {
    const problems=publishProblems({title:page.title,slug:page.slug,description:page.description,items});
    if(problems.length) throw new SpecialValidationError(`A página não foi publicada. ${problems.join(' ')}`);
  }
  const now=nextUpdatedAt(page.updated_at);
  const result=a.status==='published'
    ? await env.CATALOG_DB.prepare("UPDATE special_pages SET status='published',published_at=COALESCE(published_at,?),updated_at=? WHERE id=? AND updated_at=?").bind(now,now,page.id,page.updated_at).run()
    : await env.CATALOG_DB.prepare("UPDATE special_pages SET status='draft',updated_at=? WHERE id=? AND updated_at=?").bind(now,page.id,page.updated_at).run();
  if(!result.meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a novamente antes de publicar.');
  return {...links(a.status,now,a.status==='published'?(page.published_at ?? now):page.published_at),changed:true};
}

const EDIT_FIELDS:Record<string,number>={title:120,description:600,label:40,notice:300,background_color:7,hero_image_alt:160,seo_title:70,seo_description:200,og_title:90,og_description:200,card_title:CARD_TITLE_MAX,card_note:CARD_NOTE_MAX};
export async function updateSpecial(env:Env,input:unknown):Promise<Obj> {
  const a=object(input),page=await getPage(env,{page_id:a.page_id});
  if(Object.hasOwn(a,'slug') || Object.hasOwn(a,'status')) throw new SpecialValidationError('Slug e status não podem ser alterados por esta ferramenta.');
  if(a.expected_updated_at!==undefined && (typeof a.expected_updated_at!=='string' || a.expected_updated_at!==page.updated_at)) throw new SpecialValidationError('A página foi alterada desde expected_updated_at. Consulte-a novamente antes de salvar.');
  const set:string[]=[], values:(string|number|null)[]=[];
  for(const [key,max] of Object.entries(EDIT_FIELDS)) if(Object.hasOwn(a,key)) {
    const v=field(a,key,max,key==='title'||key==='description');
    if(key==='background_color' && v && !/^#[0-9a-fA-F]{6}$/.test(v)) throw new SpecialValidationError('background_color deve estar no formato #RRGGBB.');
    set.push(`${key}=?`); values.push(v||null);
  }
  if(Object.hasOwn(a,'page_background_color')) { set.push('page_background_color=?'); values.push(backgroundColor(a)); }
  if(Object.hasOwn(a,'page_background_image_url')) { set.push('page_background_image_url=?'); values.push(image(a,'page_background_image_url')); }
  if(Object.hasOwn(a,'hero_content_background_color')) { const color=field(a,'hero_content_background_color',7); if(color && !/^#[0-9a-fA-F]{6}$/.test(color)) throw new SpecialValidationError('hero_content_background_color deve estar no formato #RRGGBB.'); set.push('hero_content_background_color=?'); values.push(color||null); }
  if(Object.hasOwn(a,'hero_content_background_image_url')) { set.push('hero_content_background_image_url=?'); values.push(image(a,'hero_content_background_image_url')); }
  for(const key of Object.keys(backgroundEnums)) if(Object.hasOwn(a,key)) { set.push(`${key}=?`); values.push(backgroundOption(key,a[key])); }
  // Campos da home: o que não vier fica como está, e todos são conferidos antes de montar o UPDATE.
  if(Object.hasOwn(a,'list_section')) { set.push('list_section=?'); values.push(homeSection(a.list_section)); }
  if(Object.hasOwn(a,'list_rank')) { set.push('list_rank=?'); values.push(homeRank(a.list_rank)); }
  if(Object.hasOwn(a,'listed')) { set.push('listed=?'); values.push(homeListed(a.listed)); }
  const hasNote=Object.hasOwn(a,'note'), note=hasNote?field(a,'note',500):'';
  if(!set.length && !hasNote) throw new SpecialValidationError('Informe ao menos um campo para atualizar.');
  const now=nextUpdatedAt(page.updated_at);
  if(!hasNote) {
    const r=await env.CATALOG_DB.prepare(`UPDATE special_pages SET ${set.join(',')},updated_at=? WHERE id=? AND updated_at=?`).bind(...values,now,page.id,page.updated_at).run();
    if(!r.meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a novamente.');
  } else {
    const component=(await components(env,page.id)).find(c=>c.type==='shopping_list');
    if(!component) {
      const updated=serializeShoppingList({note,groups:[]});
      const r=await env.CATALOG_DB.batch([
        env.CATALOG_DB.prepare("INSERT INTO special_components(page_id,type,position,config,created_at,updated_at) SELECT id,'shopping_list',COALESCE((SELECT MAX(position)+1 FROM special_components WHERE page_id=?),0),?,?,? FROM special_pages WHERE id=? AND updated_at=? AND NOT EXISTS(SELECT 1 FROM special_components WHERE page_id=? AND type='shopping_list')").bind(page.id,updated,now,now,page.id,page.updated_at,page.id),
        env.CATALOG_DB.prepare(`UPDATE special_pages SET ${set.length?set.join(',')+',':''}updated_at=? WHERE id=? AND updated_at=? AND EXISTS(SELECT 1 FROM special_components WHERE page_id=? AND type='shopping_list' AND config=? AND updated_at=?)`).bind(...values,now,page.id,page.updated_at,page.id,updated,now),
      ]);
      if(!r[0].meta.changes || !r[1].meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a novamente.');
      return {page_id:page.id,updated_at:now,editor_url:pageLinks(page).editor_url};
    }
    const config=parseShoppingList(component.config);config.note=note;const updated=serializeShoppingList(config);
    const r=await env.CATALOG_DB.batch([
      env.CATALOG_DB.prepare('UPDATE special_components SET config=?,updated_at=? WHERE id=? AND page_id=? AND config=? AND EXISTS(SELECT 1 FROM special_pages WHERE id=? AND updated_at=?)').bind(updated,now,component.id,page.id,component.config,page.id,page.updated_at),
      env.CATALOG_DB.prepare(`UPDATE special_pages SET ${set.length?set.join(',')+',':''}updated_at=? WHERE id=? AND updated_at=? AND EXISTS(SELECT 1 FROM special_components WHERE id=? AND page_id=? AND config=? AND updated_at=?)`).bind(...values,now,page.id,page.updated_at,component.id,page.id,updated,now),
    ]);
    if(!r[0].meta.changes || !r[1].meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a novamente.');
  }
  return {page_id:page.id,updated_at:now,editor_url:pageLinks(page).editor_url};
}
function decodeBase64(value:unknown):Uint8Array {
  if(typeof value!=='string' || !value || value.startsWith('data:') || value.length%4!==0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new SpecialValidationError('content deve ser base64 válido, sem prefixo data:.');
  if(value.length > Math.ceil(500*1024/3)*4) throw new SpecialValidationError('A imagem deve ter no máximo 500 KB.');
  try { return Uint8Array.from(atob(value),c=>c.charCodeAt(0)); } catch { throw new SpecialValidationError('content deve ser base64 válido, sem prefixo data:.'); }
}
export async function uploadSpecialImage(env:Env,input:unknown):Promise<Obj> {
  const a=object(input),kind=a.kind as SpecialImage;
  if(!Object.hasOwn(SPECIAL_LIMITS,kind)) throw new SpecialValidationError(`kind deve ser um destes: ${Object.keys(SPECIAL_LIMITS).join(', ')}.`);
  if(kind!=='hero' && Object.hasOwn(a,'alt')) throw new SpecialValidationError('alt só pode ser informado para hero.');
  if(kind!=='card' && Object.hasOwn(a,'tipo')) throw new SpecialValidationError('tipo só pode ser informado para card.');
  if(Object.hasOwn(a,'tipo') && a.tipo!=='foto' && a.tipo!=='ilustracao') throw new SpecialValidationError('tipo deve ser "foto" ou "ilustracao".');
  const alt=Object.hasOwn(a,'alt')?field(a,'alt',160):null, bytes=decodeBase64(a.content), checked=checkSpecialMedia(kind,bytes);
  if(!checked.ok) throw new SpecialValidationError(checked.error);
  const page=await getPage(env,{page_id:a.page_id});
  if(!env.CATEGORY_MEDIA) throw new SpecialValidationError('Uploads indisponíveis: bucket de mídia não configurado.');
  const column=IMAGE_COLUMN[kind];
  // Sem `tipo`, a transparência do arquivo decide: arte recortada é ilustração, o resto é foto.
  const cardKind=kind==='card'?(a.tipo as CardImageKind|undefined)??detectCardImageKind(bytes):undefined;
  const key=await specialMediaKey(page.slug,kind,bytes,checked.file.ext,cardKind), url=specialMediaUrl(key), old=page[column];
  await env.CATEGORY_MEDIA.put(key,bytes,{httpMetadata:{contentType:checked.file.type}});
  const now=nextUpdatedAt(page.updated_at);
  const query=kind==='hero' && alt!==null ? 'UPDATE special_pages SET hero_image_url=?,hero_image_alt=?,updated_at=? WHERE id=? AND updated_at=?' : `UPDATE special_pages SET ${column}=?,updated_at=? WHERE id=? AND updated_at=?`;
  const binds=kind==='hero' && alt!==null?[url,alt||null,now,page.id,page.updated_at]:[url,now,page.id,page.updated_at];
  const r=await env.CATALOG_DB.prepare(query).bind(...binds).run();
  if(!r.meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a e tente novamente.');
  const oldKey=specialKeyFromUrl(old);
  if(oldKey && old!==url) await env.CATEGORY_MEDIA.delete(oldKey).catch(()=>console.error('Falha ao remover imagem antiga de especial'));
  return {page_id:page.id,kind,url,...(cardKind?{tipo:cardKind}:{}),width:checked.file.width,height:checked.file.height,size:bytes.length,updated_at:now};
}
/** Só mexe em listas de compras: a vitrine de ofertas selecionadas tem a ferramenta dela. */
export async function saveSpecialItem(env:Env,input:unknown):Promise<Obj> {
  const a=object(input); if(!Object.hasOwn(a,'description')) throw new SpecialValidationError('description é obrigatório; use texto vazio se necessário.');
  const page=await getPage(env,{page_id:a.page_id}),groupName=field(a,'group_name',80,true),name=field(a,'name',120,true),description=field(a,'description',300),itemId=field(a,'item_id',40);
  const rows=(await components(env,page.id)).filter(c=>c.type==='shopping_list');
  let chosen=rows[0] as Component | undefined;
  let config=parseShoppingList(chosen?.config);
  if(itemId) {
    const found=rows.find(r=>parseShoppingList(r.config).groups.some(g=>g.items.some(i=>i.id===itemId)));
    if(!found) throw new SpecialValidationError('Item não encontrado na página.');
    chosen=found;config=parseShoppingList(chosen.config);
  }
  const taken=new Set(config.groups.flatMap(g=>[g.id,...g.items.map(i=>i.id)]));
  let item=config.groups.flatMap(g=>g.items).find(i=>i.id===itemId);
  const oldGroup=item?config.groups.find(g=>g.items.some(i=>i.id===itemId)):undefined;
  let target=config.groups.find(g=>g.name.toLocaleLowerCase('pt-BR')===groupName.toLocaleLowerCase('pt-BR'));
  if(!target) {target={id:newId('g',taken),name:groupName,items:[]};config.groups.push(target);}
  let productId=item?.product_id||null;
  if(Object.hasOwn(a,'publication')) { const pub=field(a,'publication',250);productId=pub?(await findOffer(env.CATALOG_DB,pub)).product_id:null; }
  // Editar sem informar `quantity` mantém a de hoje; criar sem informar vale 1.
  const times=Object.hasOwn(a,'quantity')&&a.quantity!=null?quantity(a):null;
  if(item) {item.name=name;item.description=description;item.product_id=productId;if(times!==null)item.quantity=times;if(oldGroup && oldGroup!==target){oldGroup.items=oldGroup.items.filter(i=>i.id!==itemId);target.items.push(item);}}
  else {item={id:newId('i',taken),name,description,product_id:productId,quantity:times??1};target.items.push(item);}
  const now=nextUpdatedAt(page.updated_at),newConfig=serializeShoppingList(config);
  if(!chosen) {
    const results=await env.CATALOG_DB.batch([
      env.CATALOG_DB.prepare("INSERT INTO special_components(page_id,type,position,config,created_at,updated_at) SELECT id,'shopping_list',COALESCE((SELECT MAX(position)+1 FROM special_components WHERE page_id=?),0),?,?,? FROM special_pages WHERE id=? AND updated_at=? AND NOT EXISTS(SELECT 1 FROM special_components WHERE page_id=? AND type='shopping_list')").bind(page.id,newConfig,now,now,page.id,page.updated_at,page.id),
      env.CATALOG_DB.prepare("UPDATE special_pages SET updated_at=? WHERE id=? AND updated_at=? AND EXISTS(SELECT 1 FROM special_components WHERE page_id=? AND type='shopping_list' AND config=? AND updated_at=?)").bind(now,page.id,page.updated_at,page.id,newConfig,now),
    ]);
    if(!results[0].meta.changes||!results[1].meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a e tente novamente.');
    return {page_id:page.id,group_id:target.id,item_id:item.id,product_id:item.product_id,updated_at:now};
  }
  const results=await env.CATALOG_DB.batch([
    env.CATALOG_DB.prepare('UPDATE special_components SET config=?,updated_at=? WHERE id=? AND page_id=? AND config=? AND EXISTS(SELECT 1 FROM special_pages WHERE id=? AND updated_at=?)').bind(newConfig,now,chosen.id,page.id,chosen.config,page.id,page.updated_at),
    env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=? AND updated_at=? AND EXISTS(SELECT 1 FROM special_components WHERE id=? AND page_id=? AND config=? AND updated_at=?)').bind(now,page.id,page.updated_at,chosen.id,page.id,newConfig,now),
  ]);
  if(!results[0].meta.changes||!results[1].meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Consulte-a e tente novamente.');
  return {page_id:page.id,group_id:target.id,item_id:item.id,product_id:item.product_id,updated_at:now};
}
export async function searchSpecialOffers(env:Env,input:unknown):Promise<Obj> {
  const a=object(input),q=field(a,'q',120,true),store=typeof a.store==='number' && Number.isSafeInteger(a.store) && a.store>0 ? String(a.store) : field(a,'store',100);
  if(q.length<2) throw new SpecialValidationError('q deve conter pelo menos 2 caracteres.');
  const limit=a.limit===undefined?12:Number(a.limit);
  if(!Number.isInteger(limit)||limit<1||limit>20) throw new SpecialValidationError('limit deve ser um número de 1 a 20.');
  const rows=await findSpecialPublications(env,q,store,limit);
  return {results:rows.map(r=>({product_id:r.product_id,name:r.name,slug:r.slug,store:r.store_name,price:r.price,state:offerState(r),publish_on:r.publish_on||null,url:`https://descontobom.com/promocao/${encodeURIComponent(r.slug)}`}))};
}

/**
 * Ferramenta MCP: põe o link de uma oferta na mesma fila da tela /envios, de onde uma Spider
 * conectada o retira, abre a página e publica. Nada é publicado durante esta chamada.
 */
export async function queueOfferUrl(env:{DB:D1Database},args:unknown):Promise<Record<string,unknown>> {
  const address=typeof (args as {url?:unknown})?.url==='string'?((args as {url:string}).url).trim():'';
  if(!address) throw new SpecialValidationError('Informe a URL da oferta.');
  if(/descontobom\.com/i.test(address)) throw new SpecialValidationError('Envie o endereço da oferta na loja, não um link do DescontoBom.');
  if(!validManualUrl(address)) throw new SpecialValidationError('URL inválida. Use um endereço público começando com http:// ou https://, sem espaços, sem usuário ou senha e com no máximo 2048 caracteres.');
  const queued=await enqueueManualOffer(env.DB,address);
  return {
    queue_id:queued.id,
    url:address,
    status:queued.status,
    status_label:QUEUE_STATUS_LABELS[queued.status]??queued.status,
    duplicate:queued.duplicate,
    created_at:queued.created_at,
    message:queued.duplicate
      ?'Esse endereço já estava na fila; nada foi enfileirado de novo.'
      :'Link na fila. Uma Spider conectada abre a página, extrai os dados e publica a oferta em alguns minutos.',
    queue_url:'https://manager.descontobom.com/envios',
  };
}
