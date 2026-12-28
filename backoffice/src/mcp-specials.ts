import { isValidSlug, normalizeSlug, parsePromotionSlug, newId, parseShoppingList, serializeShoppingList, publishProblems, type SpecialGroup } from './specials.ts';

interface Env { CATALOG_DB: D1Database }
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
async function findOffer(db: D1Database, input: unknown): Promise<{ product_id: string; name: string; slug: string }> {
  const slug = offerSlug(input);
  const offer = await db.prepare('SELECT cl.product_id,p.name,cl.slug FROM catalog_latest cl JOIN products p ON p.id=cl.product_id JOIN publishings pb ON pb.id=cl.publishing_id WHERE cl.slug=? AND p.deleted_at IS NULL AND pb.deleted_at IS NULL').bind(slug).first<{product_id:string;name:string;slug:string}>();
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
      items.push({id:newId('i',used),name:itemName,description:itemDescription,product_id:offer?.product_id ?? null});
    }
    groups.push({id:newId('g',used),name,items});
  }
  const publish=a.publish===true, problems=publishProblems({title,slug,description,items:total});
  if (publish && problems.length) throw new SpecialValidationError(problems.join(' '));
  const label=field(a,'label',40), notice=field(a,'notice',300), alt=field(a,'hero_image_alt',160), seoTitle=field(a,'seo_title',70), seoDesc=field(a,'seo_description',200), ogTitle=field(a,'og_title',90), ogDesc=field(a,'og_description',200), hero=image(a,'hero_image_url'), ogImage=image(a,'og_image_url'), note=field(a,'note',500);
  const token=crypto.randomUUID(), now=new Date().toISOString(), status=publish?'published':'draft';
  if (await env.CATALOG_DB.prepare('SELECT 1 FROM special_pages WHERE slug=?').bind(slug).first()) throw new SpecialValidationError('Já existe uma página especial com este slug.');
  const config=serializeShoppingList({note,groups});
  await env.CATALOG_DB.batch([
    env.CATALOG_DB.prepare('INSERT INTO special_pages(slug,status,label,title,description,notice,hero_image_url,hero_image_alt,background_color,seo_title,seo_description,og_title,og_description,og_image,preview_token,published_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(slug,status,label||null,title,description,notice||null,hero,alt||null,bg||null,seoTitle||null,seoDesc||null,ogTitle||null,ogDesc||null,ogImage,token,publish?now:null,now,now),
    env.CATALOG_DB.prepare("INSERT INTO special_components(page_id,type,position,config,created_at,updated_at) SELECT id,'shopping_list',0,?,?,? FROM special_pages WHERE slug=? AND preview_token=?").bind(config,now,now,slug,token),
  ]);
  const page=await env.CATALOG_DB.prepare('SELECT id FROM special_pages WHERE slug=? AND preview_token=?').bind(slug,token).first<{id:number}>();
  if (!page) throw new SpecialValidationError('Página criada, mas não foi possível recuperar seu identificador.');
  return {page_id:page.id,slug,status,editor_url:`https://manager.descontobom.com/especiais/${page.id}`,url:`https://descontobom.com/especiais/${slug}`,preview_url:publish?null:`https://descontobom.com/especiais/${slug}?previa=${encodeURIComponent(token)}`,groups:groups.map(g=>({id:g.id,name:g.name,items:g.items.length}))};
}
export async function addSpecialOffer(env: Env, input: unknown): Promise<Obj> {
  const a=object(input), pageId=Number(a.page_id);
  if (!Number.isSafeInteger(pageId) || pageId<1) throw new SpecialValidationError('page_id deve ser um identificador válido.');
  const groupName=field(a,'group_name',80,true), customName=field(a,'name',120), description=field(a,'description',300);
  const offer=await findOffer(env.CATALOG_DB,a.publication);
  const page=await env.CATALOG_DB.prepare('SELECT id,slug,status FROM special_pages WHERE id=?').bind(pageId).first<{id:number;slug:string;status:string}>();
  if (!page) throw new SpecialValidationError('Página especial não encontrada.');
  const component=await env.CATALOG_DB.prepare("SELECT id,config FROM special_components WHERE page_id=? AND type='shopping_list' ORDER BY position,id LIMIT 1").bind(pageId).first<{id:number;config:string}>();
  if (!component) throw new SpecialValidationError('A página não possui um componente de lista de compras.');
  const config=parseShoppingList(component.config), taken=new Set(config.groups.flatMap(g=>[g.id,...g.items.map(i=>i.id)]));
  let group=config.groups.find(g=>g.name.toLocaleLowerCase('pt-BR')===groupName.toLocaleLowerCase('pt-BR'));
  if (!group) { group={id:newId('g',taken),name:groupName,items:[]}; config.groups.push(group); }
  const existing=group.items.find(i=>i.product_id===offer.product_id);
  if (existing) return {page_id:page.id,group_id:group.id,item_id:existing.id,product_id:offer.product_id,already_present:true};
  const item={id:newId('i',taken),name:customName || offer.name.slice(0,120),description,product_id:offer.product_id};
  group.items.push(item);
  const now=new Date().toISOString();
  const results=await env.CATALOG_DB.batch([
    env.CATALOG_DB.prepare('UPDATE special_components SET config=?,updated_at=? WHERE id=? AND page_id=? AND config=?').bind(serializeShoppingList(config),now,component.id,page.id,component.config),
    env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=?').bind(now,page.id),
  ]);
  if (!results[0].meta.changes) throw new SpecialValidationError('A página foi alterada simultaneamente. Leia o estado atual e tente novamente.');
  return {page_id:page.id,group_id:group.id,item_id:item.id,product_id:offer.product_id,already_present:false,editor_url:`https://manager.descontobom.com/especiais/${page.id}`,url:`https://descontobom.com/especiais/${page.slug}`,status:page.status};
}
