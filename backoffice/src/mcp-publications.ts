import { SpecialValidationError } from './mcp-specials.ts';
import { publicationMatch } from './publication-search.ts';
import { offerState } from './specials.ts';

interface Env { CATALOG_DB: D1Database }
type Tag = { id: number; slug: string; total: number };
type Cursor = { date: string | null; id: number };
type Row = { product_id: string; publishing_id: number; slug: string; name: string; price: number; full_price: number; picture: string; store: string | null; publish_on: string | null; offer_status: string | null; expired_at: string | null; last_checked_at: string | null };

function parseCursor(value: unknown): Cursor | null {
  if (value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > 300) throw new SpecialValidationError('cursor inválido.');
  try {
    const c = JSON.parse(atob(value));
    if (!c || (c.date !== null && (typeof c.date !== 'string' || c.date.length > 80)) || !Number.isSafeInteger(c.id) || c.id < 1) throw new Error();
    return c;
  } catch { throw new SpecialValidationError('cursor inválido.'); }
}

/** Busca por índices existentes, sem contagem total nem paginação por OFFSET. */
export async function searchCatalogPublications(env: Env, input: unknown): Promise<Record<string, unknown>> {
  const a = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  if (a.q !== undefined && typeof a.q !== 'string') throw new SpecialValidationError('q deve ser texto.');
  const q = (a.q as string | undefined)?.trim() ?? '';
  if (q.length > 120 || (q && q.length < 2)) throw new SpecialValidationError('q deve ter de 2 a 120 caracteres.');
  const match = q ? publicationMatch(q) : null;
  if (q && !match) throw new SpecialValidationError('q deve conter letras ou números.');
  const status = a.status ?? '';
  if (typeof status !== 'string' || !['', 'active', 'expired'].includes(status)) throw new SpecialValidationError('status deve ser active ou expired.');
  const limit = a.limit === undefined ? 20 : a.limit;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 20) throw new SpecialValidationError('limit deve ser um número de 1 a 20.');
  const cursor = parseCursor(a.cursor);
  let categoryId: number | null = null;
  if (a.category !== undefined && a.category !== '') {
    const category = a.category;
    const numeric = typeof category === 'number' && Number.isSafeInteger(category) && category > 0;
    if (!numeric && (typeof category !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(category) || category.length > 120)) throw new SpecialValidationError('category deve ser um ID numérico ou slug de categoria.');
    const found = await env.CATALOG_DB.prepare(`SELECT id FROM categories WHERE ${numeric ? 'id' : 'slug'}=? AND deleted_at IS NULL`).bind(category).first<{id:number}>();
    if (!found) return { results: [], next_cursor: null };
    categoryId = found.id;
  }
  if (a.tags !== undefined && (!Array.isArray(a.tags) || a.tags.length > 8 || a.tags.some(v => typeof v !== 'string' || v.length > 120 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v)))) throw new SpecialValidationError('tags deve ser uma lista de até 8 slugs válidos.');
  const slugs = [...new Set((a.tags as string[] | undefined) ?? [])];
  let tags: Tag[] = [];
  if (slugs.length) {
    const result = await env.CATALOG_DB.prepare(`SELECT t.id,t.slug,COALESCE(tc.total_products,0) AS total FROM tags t LEFT JOIN catalog_tag_counts tc ON tc.tag_id=t.id WHERE t.deleted_at IS NULL AND t.slug IN (${slugs.map(() => '?').join(',')})`).bind(...slugs).all<Tag>();
    tags = result.results;
    if (tags.length !== slugs.length) return { results: [], next_cursor: null };
    tags.sort((x,y) => x.total - y.total);
  }
  // Para termos comuns, ordenar todos os produtos do FTS é caro. Sondar até 301 resultados permite escolher
  // o índice por data e testar o conjunto FTS, parando assim que a página estiver cheia.
  const ftsDriven = match ? (await env.CATALOG_DB.prepare('SELECT rowid FROM products_fts WHERE products_fts MATCH ? LIMIT 301').bind(match).all<{rowid:number}>()).results.length <= 300 : false;
  const binds: (string | number)[] = [], where = ['p.deleted_at IS NULL', 'pb.deleted_at IS NULL'];
  let from: string, orderDate = 'cl.publish_on', orderId = 'cl.publishing_id';
  if (match && ftsDriven) {
    from = 'products p CROSS JOIN catalog_latest cl ON cl.product_id=p.id JOIN publishings pb ON pb.id=cl.publishing_id';
    where.push('p.rowid IN (SELECT rowid FROM products_fts WHERE products_fts MATCH ?)'); binds.push(match);
    if (categoryId !== null) { where.push('EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=cl.product_id AND pc.category_id=?)'); binds.push(categoryId); }
  } else if (categoryId !== null) {
    const index = status ? 'idx_category_listing_status_date' : 'idx_category_listing_date';
    from = `catalog_category_listing cat INDEXED BY ${index} CROSS JOIN catalog_latest cl ON cl.product_id=cat.product_id AND cl.publishing_id=cat.publishing_id JOIN products p ON p.id=cl.product_id JOIN publishings pb ON pb.id=cl.publishing_id`;
    where.push('cat.category_id=?'); binds.push(categoryId);
    if (status) { where.push('cat.offer_status=?'); binds.push(status); }
    orderDate = 'cat.publish_on'; orderId = 'cat.publishing_id';
  } else if (tags.length && tags[0].total > 0 && tags[0].total <= 300) {
    from = 'product_tags driver INDEXED BY idx_product_tags_tag CROSS JOIN catalog_latest cl ON cl.product_id=driver.product_id JOIN products p ON p.id=cl.product_id JOIN publishings pb ON pb.id=cl.publishing_id';
    where.push('driver.tag_id=?'); binds.push(tags[0].id); tags = tags.slice(1);
  } else {
    from = `catalog_latest cl INDEXED BY ${status ? 'idx_catalog_latest_status_date' : 'idx_catalog_latest_date'} CROSS JOIN products p ON p.id=cl.product_id JOIN publishings pb ON pb.id=cl.publishing_id`;
  }
  if (match && !ftsDriven) { where.push('p.rowid IN (SELECT rowid FROM products_fts WHERE products_fts MATCH ?)'); binds.push(match); }
  if (status && !(categoryId !== null && !ftsDriven)) { where.push('cl.offer_status=?'); binds.push(status); }
  for (const tag of tags) { where.push('EXISTS (SELECT 1 FROM product_tags pt WHERE pt.product_id=cl.product_id AND pt.tag_id=?)'); binds.push(tag.id); }
  const baseWhere = [...where], baseBinds = [...binds];
  if (cursor) {
    if (cursor.date === null) { where.push(`${orderDate} IS NULL AND ${orderId}<?`); binds.push(cursor.id); }
    else { where.push(`(${orderDate},${orderId}) < (?,?)`); binds.push(cursor.date,cursor.id); }
  } else where.push(`${orderDate} IS NOT NULL`);
  const query = (clauses: string[]) => `SELECT cl.product_id,cl.publishing_id,cl.slug,p.name,p.discounted_price AS price,COALESCE(p.full_price,0) AS full_price,COALESCE(p.picture,'') AS picture,s.name AS store,cl.publish_on,cl.offer_status,pb.expired_at,COALESCE(pb.last_checked_at,cl.publish_on) AS last_checked_at FROM ${from} LEFT JOIN stores s ON s.id=cl.store_id WHERE ${clauses.join(' AND ')} ORDER BY ${orderDate} DESC,${orderId} DESC LIMIT ?`;
  const rows = (await env.CATALOG_DB.prepare(query(where)).bind(...binds,limit+1).all<Row>()).results;
  // Datas nulas vêm por último. Consultá-las separadamente preserva o intervalo indexado das páginas normais.
  if (cursor?.date !== null && rows.length < limit+1) {
    const missing = await env.CATALOG_DB.prepare(query([...baseWhere,`${orderDate} IS NULL`])).bind(...baseBinds,limit+1-rows.length).all<Row>();
    rows.push(...missing.results);
  }
  const more = rows.length > limit, page = rows.slice(0, limit), last = page[page.length-1];
  return { results: page.map(r => ({ product_id:r.product_id, publishing_id:r.publishing_id, name:r.name, slug:r.slug, url:`https://descontobom.com/promocao/${encodeURIComponent(r.slug)}`, store:r.store, price:r.price, full_price:r.full_price, picture:r.picture, publish_on:r.publish_on, status:r.offer_status, state:offerState(r) })), next_cursor: more && last ? btoa(JSON.stringify({date:last.publish_on,id:last.publishing_id})) : null };
}
