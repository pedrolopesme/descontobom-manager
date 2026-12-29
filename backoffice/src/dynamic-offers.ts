import { publicationMatch } from './publication-search.ts';
import { offerState, type OfferRow } from './specials.ts';

// Componente "Ofertas dinâmicas" (`dynamic_offers`): em vez de ofertas escolhidas à mão, guarda um
// filtro (termo, tags e/ou categoria) e mostra o que atende a ele naquele momento.
// Este módulo é a única leitura/gravação da config no Manager e a **única** busca usada tanto pela
// prévia do editor quanto pelo MCP — a tela e o assistente precisam ver a mesma coisa que o site.
// O site repete a leitura em site/lib/specials/dynamicOffers.mjs; os limites são os mesmos.

interface Env { CATALOG_DB: D1Database }

export const DYNAMIC_TITLE_MAX = 80, DYNAMIC_SUBTITLE_MAX = 160;
export const DYNAMIC_TERM_MIN = 2, DYNAMIC_TERM_MAX = 30;
export const MAX_DYNAMIC_TAGS = 5, MAX_DYNAMIC_LIMIT = 12;
export const DYNAMIC_SORTS = [
  { id: 'recent', label: 'Mais recentes' },
  { id: 'discount', label: 'Maior desconto' },
  { id: 'price', label: 'Menor preço' },
] as const;
export type DynamicSort = (typeof DYNAMIC_SORTS)[number]['id'];
export const DYNAMIC_TAGS_MODES = [
  { id: 'any', label: 'qualquer uma' },
  { id: 'all', label: 'todas' },
] as const;
export type DynamicTagsMode = (typeof DYNAMIC_TAGS_MODES)[number]['id'];
export type DynamicFilter = { term: string; tags: string[]; tags_mode: DynamicTagsMode; category: string };
export type DynamicOffersConfig = { title: string; subtitle: string; layout: string; limit: number; sort: DynamicSort; filter: DynamicFilter };

/** Quantas ofertas cada diagramação pede quando ninguém escolheu um número. */
export const DEFAULT_LIMIT_BY_LAYOUT: Record<string, number> = { cards: 6, highlight: 4, grid: 8, ranking: 5, single: 1, band: 6 };
export const DEFAULT_DYNAMIC_LAYOUT = 'grid';

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const slug = (value: unknown) => {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(raw) && raw.length <= 80 ? raw : '';
};
const safeJson = (raw: string) => { try { return JSON.parse(raw); } catch { return null; } };

/** "Oferta única" mostra uma só, por definição do desenho. */
export function limitForLayout(layout: string, limit: unknown): number {
  if (layout === 'single') return 1;
  const asked = Number(limit);
  if (!Number.isInteger(asked) || asked < 1) return DEFAULT_LIMIT_BY_LAYOUT[layout] ?? DEFAULT_LIMIT_BY_LAYOUT.grid;
  return Math.min(asked, MAX_DYNAMIC_LIMIT);
}

/** Mesma garantia dos outros tipos: config quebrada nunca lança, vira um componente sem filtro. */
export function parseDynamicOffers(raw: unknown, layouts: string[] = []): DynamicOffersConfig {
  const source = typeof raw === 'string' ? safeJson(raw) : raw;
  const obj = source && typeof source === 'object' && !Array.isArray(source) ? source as Record<string, unknown> : {};
  const rawFilter = obj.filter && typeof obj.filter === 'object' && !Array.isArray(obj.filter) ? obj.filter as Record<string, unknown> : {};
  const term = text(rawFilter.term, DYNAMIC_TERM_MAX);
  const tags: string[] = [];
  for (const entry of Array.isArray(rawFilter.tags) ? rawFilter.tags : []) {
    const value = slug(entry);
    if (value && !tags.includes(value)) tags.push(value);
    if (tags.length >= MAX_DYNAMIC_TAGS) break;
  }
  const layout = layouts.includes(String(obj.layout)) ? String(obj.layout) : DEFAULT_DYNAMIC_LAYOUT;
  return {
    title: text(obj.title, DYNAMIC_TITLE_MAX),
    subtitle: text(obj.subtitle, DYNAMIC_SUBTITLE_MAX),
    layout,
    limit: limitForLayout(layout, obj.limit),
    sort: DYNAMIC_SORTS.some(s => s.id === obj.sort) ? obj.sort as DynamicSort : 'recent',
    filter: {
      term: term.length >= DYNAMIC_TERM_MIN ? term : '',
      tags,
      tags_mode: DYNAMIC_TAGS_MODES.some(m => m.id === rawFilter.tags_mode) ? rawFilter.tags_mode as DynamicTagsMode : 'any',
      category: slug(rawFilter.category),
    },
  };
}

export function serializeDynamicOffers(config: DynamicOffersConfig): string {
  const { term, tags, tags_mode, category } = config.filter;
  return JSON.stringify({
    title: config.title,
    ...(config.subtitle ? { subtitle: config.subtitle } : {}),
    layout: config.layout,
    limit: config.limit,
    sort: config.sort,
    filter: {
      ...(term ? { term } : {}),
      ...(tags.length ? { tags, tags_mode } : {}),
      ...(category ? { category } : {}),
    },
  });
}

/** Um componente dinâmico só existe com pelo menos um filtro; os preenchidos se somam (E). */
export const hasDynamicFilter = (filter: DynamicFilter) => Boolean(filter.term || filter.tags.length || filter.category);

export function describeDynamicFilter(filter: DynamicFilter): string {
  if (!hasDynamicFilter(filter)) return 'sem filtro';
  const parts: string[] = [];
  if (filter.term) parts.push(`termo "${filter.term}"`);
  if (filter.tags.length) parts.push(filter.tags.length === 1 ? `tag ${filter.tags[0]}` : `tags ${filter.tags.join(', ')} (${filter.tags_mode === 'all' ? 'todas' : 'qualquer uma'})`);
  if (filter.category) parts.push(`categoria ${filter.category}`);
  return parts.join(' + ');
}

/* ------------------------------------------------------- tags e categorias */

export type Taxonomy = { type: 'tag' | 'category'; id: number; slug: string; name: string; total_products: number };

/** Busca de tags e categorias por nome ou slug: alimenta o autocompletar do editor e o MCP. */
export async function searchTaxonomy(env: Env, query: string, type: 'tag' | 'category' | 'both' = 'both', limit = 20): Promise<Taxonomy[]> {
  const q = query.trim().slice(0, 80);
  const take = Math.max(1, Math.min(20, Math.trunc(limit)));
  const like = `%${q.toLowerCase()}%`;
  const out: Taxonomy[] = [];
  if (type !== 'category') {
    const rows = await env.CATALOG_DB.prepare(
      `SELECT t.id,t.slug,t.name,COALESCE(tc.total_products,0) AS total_products FROM tags t LEFT JOIN catalog_tag_counts tc ON tc.tag_id=t.id
       WHERE t.deleted_at IS NULL AND (?='' OR lower(t.slug) LIKE ? OR lower(t.name) LIKE ?) ORDER BY total_products DESC,t.name LIMIT ?`,
    ).bind(q, like, like, take).all<Omit<Taxonomy, 'type'>>();
    out.push(...rows.results.map(row => ({ ...row, type: 'tag' as const })));
  }
  if (type !== 'tag') {
    const rows = await env.CATALOG_DB.prepare(
      `SELECT c.id,c.slug,c.name,(SELECT COUNT(*) FROM product_categories pc WHERE pc.category_id=c.id) AS total_products FROM categories c
       WHERE c.deleted_at IS NULL AND (?='' OR lower(c.slug) LIKE ? OR lower(c.name) LIKE ?) ORDER BY total_products DESC,c.name LIMIT ?`,
    ).bind(q, like, like, take).all<Omit<Taxonomy, 'type'>>();
    out.push(...rows.results.map(row => ({ ...row, type: 'category' as const })));
  }
  return out.slice(0, take);
}

export type ResolvedFilter = { tags: { id: number; slug: string; total: number }[]; categoryId: number | null };

/**
 * Confere que cada tag e a categoria existem. Slug errado não é gravado: a config apontaria para
 * um filtro que nunca traz nada. A mensagem sugere os parecidos, para quem errou de letra.
 */
export async function resolveDynamicFilter(env: Env, filter: DynamicFilter): Promise<{ resolved: ResolvedFilter } | { error: string }> {
  const resolved: ResolvedFilter = { tags: [], categoryId: null };
  if (filter.tags.length) {
    const rows = await env.CATALOG_DB.prepare(
      `SELECT t.id,t.slug,COALESCE(tc.total_products,0) AS total FROM tags t LEFT JOIN catalog_tag_counts tc ON tc.tag_id=t.id
       WHERE t.deleted_at IS NULL AND t.slug IN (${filter.tags.map(() => '?').join(',')})`,
    ).bind(...filter.tags).all<{ id: number; slug: string; total: number }>();
    const found = new Map(rows.results.map(row => [row.slug, row]));
    const missing = filter.tags.filter(tag => !found.has(tag));
    if (missing.length) {
      const near = await searchTaxonomy(env, missing[0], 'tag', 5);
      return { error: `${missing.length === 1 ? 'Tag não encontrada' : 'Tags não encontradas'}: ${missing.join(', ')}.${near.length ? ` Parecidas: ${near.map(t => t.slug).join(', ')}.` : ''}` };
    }
    // Da menor para a maior: a menor dirige a consulta quando todas as tags são exigidas.
    resolved.tags = filter.tags.map(tag => found.get(tag)!).sort((a, b) => a.total - b.total);
  }
  if (filter.category) {
    const row = await env.CATALOG_DB.prepare('SELECT id FROM categories WHERE slug=? AND deleted_at IS NULL').bind(filter.category).first<{ id: number }>();
    if (!row) {
      const near = await searchTaxonomy(env, filter.category, 'category', 5);
      return { error: `Categoria não encontrada: ${filter.category}.${near.length ? ` Parecidas: ${near.map(c => c.slug).join(', ')}.` : ''}` };
    }
    resolved.categoryId = row.id;
  }
  return { resolved };
}

/**
 * Tag grande ordenada por desconto ou preço é cara: o banco precisa percorrer **todos** os produtos
 * da tag para ordenar (medido em produção: 71 mil linhas lidas com `frete-gratis` por desconto,
 * contra 516 pela data). Não impede nada — a página guarda 5 minutos na borda —, mas quem edita
 * merece saber que existe um filtro equivalente e barato.
 */
export const BIG_TAG = 300;
export function dynamicCostWarning(config: DynamicOffersConfig, resolved: ResolvedFilter): string {
  if (config.sort === 'recent' || !resolved.tags.length) return '';
  const biggest = resolved.tags.reduce((max, tag) => Math.max(max, tag.total), 0);
  if (biggest <= BIG_TAG) return '';
  return `Ordenar por ${config.sort === 'discount' ? 'maior desconto' : 'menor preço'} numa tag com ${biggest} produtos faz o catálogo inteiro da tag ser percorrido: a página demora mais para montar. "Mais recentes" sai muito mais barato.`;
}

const ORDER: Record<DynamicSort, string> = {
  recent: 'cl.publish_on DESC,cl.publishing_id DESC',
  discount: 'p.discount_percentage DESC,cl.publishing_id DESC',
  price: 'p.discounted_price ASC,cl.publishing_id DESC',
};

/**
 * As ofertas que entrariam agora. Mesmas regras do site: só ofertas ativas no catálogo, o estado
 * conferido depois (expirada não aparece) e o teto do componente.
 * Em "todas as tags", a tag com **menos** produtos dirige a consulta e as demais viram EXISTS —
 * é o que decide quantas linhas o D1 lê.
 */
export async function searchDynamicOffers(env: Env, config: DynamicOffersConfig, resolved: ResolvedFilter, now = new Date()): Promise<OfferRow[]> {
  if (!hasDynamicFilter(config.filter)) return [];
  const { term, tags_mode: mode } = config.filter;
  const match = term ? publicationMatch(term) : null;
  if (term && !match) return [];

  const where = ['p.deleted_at IS NULL', 'pb.deleted_at IS NULL', "COALESCE(cl.offer_status,pb.offer_status)='active'"];
  const binds: (string | number)[] = [];
  let from = 'catalog_latest cl JOIN publishings pb ON pb.id=cl.publishing_id JOIN products p ON p.id=cl.product_id';
  const driver = mode === 'all' && resolved.tags.length ? resolved.tags[0] : null;
  const rest = driver ? resolved.tags.slice(1) : [];

  if (driver) {
    from = 'product_tags driver INDEXED BY idx_product_tags_tag CROSS JOIN catalog_latest cl ON cl.product_id=driver.product_id JOIN publishings pb ON pb.id=cl.publishing_id JOIN products p ON p.id=cl.product_id';
    where.push('driver.tag_id=?'); binds.push(driver.id);
  } else if (resolved.tags.length) {
    where.push(`EXISTS (SELECT 1 FROM product_tags pt WHERE pt.product_id=cl.product_id AND pt.tag_id IN (${resolved.tags.map(() => '?').join(',')}))`);
    binds.push(...resolved.tags.map(tag => tag.id));
  }
  for (const tag of rest) { where.push('EXISTS (SELECT 1 FROM product_tags pt WHERE pt.product_id=cl.product_id AND pt.tag_id=?)'); binds.push(tag.id); }
  if (resolved.categoryId !== null) { where.push('EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=cl.product_id AND pc.category_id=?)'); binds.push(resolved.categoryId); }
  if (match) { where.push('p.rowid IN (SELECT rowid FROM products_fts WHERE products_fts MATCH ?)'); binds.push(match); }

  // Folga sobre o limite: o estado de cada oferta ainda vai derrubar as expiradas.
  const take = Math.min(config.limit * 3, 36);
  const sql = `SELECT cl.publish_on AS publish_on,cl.product_id AS product_id,cl.slug AS slug,p.name AS name,COALESCE(p.picture,'') AS picture,p.discounted_price AS price,COALESCE(p.full_price,0) AS full_price,s.name AS store_name,COALESCE(cl.offer_status,pb.offer_status) AS offer_status,pb.expired_at AS expired_at,COALESCE(pb.last_checked_at,cl.publish_on) AS last_checked_at
    FROM ${from} LEFT JOIN stores s ON s.id=cl.store_id WHERE ${where.join(' AND ')} ORDER BY ${ORDER[config.sort]} LIMIT ?`;
  const rows = await env.CATALOG_DB.prepare(sql).bind(...binds, take).all<OfferRow>();
  return rows.results.filter(row => offerState(row, now) !== 'expired').slice(0, config.limit);
}
