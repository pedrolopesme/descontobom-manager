/** Consulta do catálogo: usa o índice textual e a projeção de categorias já existentes. */
export type PublicationFilters = { q: string; store: string; category: string; sort: string; offset: number };
const orders: Record<string, { latest: string; category: string; latestIndex: string; categoryIndex: string }> = {
  recent: { latest: 'cl.publish_on DESC, cl.publishing_id DESC', category: 'cat.publish_on DESC, cat.publishing_id DESC', latestIndex: 'idx_catalog_latest_date', categoryIndex: 'idx_category_listing_date' },
  discount: { latest: 'cl.discount DESC, cl.publishing_id DESC', category: 'cat.discount DESC, cat.publishing_id DESC', latestIndex: 'idx_catalog_latest_discount', categoryIndex: 'idx_category_listing_discount' },
  price_asc: { latest: 'cl.price ASC, cl.publishing_id DESC', category: 'cat.price ASC, cat.publishing_id DESC', latestIndex: 'idx_catalog_latest_price', categoryIndex: 'idx_category_listing_price' },
  price_desc: { latest: 'cl.price DESC, cl.publishing_id DESC', category: 'cat.price DESC, cat.publishing_id DESC', latestIndex: 'idx_catalog_latest_price', categoryIndex: 'idx_category_listing_price' },
};

/** Tokens seguros para FTS5; segue a busca pública: palavras, sem acentos e com prefixo. */
export function publicationMatch(term: string): string | null {
  const words = term.match(/[\p{L}\p{N}]+/gu);
  return words?.length ? words.slice(0, 8).map(w => `"${w.slice(0, 40)}"*`).join(' ') : null;
}

export function buildPublicationQuery(f: PublicationFilters, perPage = 30): { sql: string; binds: (number | string)[] } {
  const sort = orders[f.sort] || orders.recent;
  const where = ['pb.deleted_at IS NULL', 'p.deleted_at IS NULL'];
  const binds: (number | string)[] = [];
  let from: string, order = sort.latest;
  if (f.q) {
    const match = publicationMatch(f.q);
    from = 'products p CROSS JOIN catalog_latest cl ON cl.product_id=p.id JOIN publishings pb ON pb.id=cl.publishing_id';
    if (match) { where.push('p.rowid IN (SELECT rowid FROM products_fts WHERE products_fts MATCH ?)'); binds.push(match); }
    else where.push('0');
  } else if (f.category && f.category !== 'none') {
    from = `catalog_category_listing cat INDEXED BY ${sort.categoryIndex} CROSS JOIN catalog_latest cl ON cl.product_id=cat.product_id AND cl.publishing_id=cat.publishing_id JOIN publishings pb ON pb.id=cl.publishing_id JOIN products p ON p.id=cl.product_id`;
    where.push('cat.category_id=?'); binds.push(Number(f.category)); order = sort.category;
  } else {
    const index = f.store ? 'idx_catalog_latest_store_date' : sort.latestIndex;
    from = `catalog_latest cl INDEXED BY ${index} JOIN publishings pb ON pb.id=cl.publishing_id JOIN products p ON p.id=cl.product_id`;
  }
  if (f.store) { where.push('cl.store_id=?'); binds.push(Number(f.store)); }
  if (f.category === 'none') where.push('NOT EXISTS (SELECT 1 FROM product_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.product_id=cl.product_id AND c.deleted_at IS NULL)');
  else if (f.category && f.q) { where.push('EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=cl.product_id AND pc.category_id=?)'); binds.push(Number(f.category)); }
  binds.push(f.offset);
  return { sql: `SELECT pb.id,cl.product_id,cl.slug,p.name,p.discounted_price,p.full_price,p.picture,p.url,s.name AS store_name,pb.publish_on FROM ${from} LEFT JOIN stores s ON s.id=cl.store_id WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${perPage + 1} OFFSET ?`, binds };
}
