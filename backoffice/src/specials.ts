// Páginas especiais (/especiais/<slug> no site), geridas aqui no Manager.
// Dados no catálogo (CATALOG_DB): special_pages + special_components (migração 0008_special_pages.sql).
// Imagens no R2 CATEGORY_MEDIA, pasta "especiais/", servidas em /midia/especiais/<arquivo>.
// Com extensão nos imports: os testes rodam este arquivo direto no Node (strip-types), que não resolve import sem extensão.
import { adminify } from './admin.ts';
import { sniff, type Sniffed } from './category-media.ts';
import { fileSlug } from './store-media.ts';

interface Env { CATALOG_DB: D1Database; CATEGORY_MEDIA?: R2Bucket }

const SITE = 'https://descontobom.com';
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/* ---------------------------------------------------------------- endereço */

/** Tira acentos, espaços e pontuação: "Volta às Aulas 2027" → "volta-as-aulas-2027". */
export function normalizeSlug(value: string): string {
  return String(value ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
}
export const SLUG_MAX = 80;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isValidSlug = (slug: string) => typeof slug === 'string' && slug.length > 0 && slug.length <= SLUG_MAX && SLUG_RE.test(slug);

/** Aceita "pacote-de-papel", "/promocao/pacote-de-papel" e a URL completa do site. Devolve o slug ou null. */
export function parsePromotionSlug(input: string): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  let candidate = raw;
  const path = raw.replace(/^https?:\/\/[^/]+/i, '');
  const match = path.match(/\/promocao\/([^/?#]+)/i);
  if (match) candidate = match[1];
  else if (/^https?:\/\//i.test(raw) || raw.includes('/')) return null;
  try { candidate = decodeURIComponent(candidate); } catch { /* mantém como veio */ }
  candidate = candidate.trim().replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(candidate) ? candidate : null;
}

/* ------------------------------------------------------- estado da oferta */

// Mesma regra de site/utils/offerStatus.ts (o Manager não importa código do site; a regra é duplicada de propósito).
const HOUR = 60 * 60 * 1000, DAY = 24 * HOUR;
export const STALE_AFTER_MS = 48 * HOUR;
export const EXPIRE_AFTER_MS = 28 * DAY;
export type OfferState = 'active' | 'stale' | 'expired';
export type OfferStateInput = { offer_status?: string | null; expired_at?: Date | string | null; last_checked_at?: Date | string | null };

/** Aceita Date, ISO e o formato legado do banco ("2024-07-15 19:44:10.058752-03:00"). */
export function parseOfferDate(value?: Date | string | null): Date | null {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const normalized = String(value).trim().replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T').replace(/(\.\d{3})\d+/, '$1');
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** expired_at vencido, offer_status='expired' ou sem conferência há mais de 28 dias ⇒ expirada. */
export function offerState(input: OfferStateInput, now: Date = new Date()): OfferState {
  const expiresAt = parseOfferDate(input.expired_at), checkedAt = parseOfferDate(input.last_checked_at);
  if (expiresAt && expiresAt.getTime() <= now.getTime()) return 'expired';
  if (input.offer_status === 'expired') return 'expired';
  if (!checkedAt) return 'stale';
  const since = Math.max(0, now.getTime() - checkedAt.getTime());
  if (since > EXPIRE_AFTER_MS) return 'expired';
  if (since > STALE_AFTER_MS) return 'stale';
  return 'active';
}
export const OFFER_STATE_LABEL: Record<OfferState, string> = { active: 'Oferta ativa', stale: 'Preço pode oscilar', expired: 'Oferta expirada' };

/* ------------------------------------------------------------------ mídia */

export const SPECIAL_MEDIA_PREFIX = '/midia/especiais/';
/** No bucket, os arquivos das páginas especiais ficam sob "especiais/". */
export const SPECIAL_BUCKET_DIR = 'especiais/';
export const OG_WIDTH = 1200, OG_HEIGHT = 630;
export const HERO_MIN_WIDTH = 1000;
export const SPECIAL_LIMITS = {
  hero: { maxBytes: 500 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'], label: 'A imagem do topo' },
  og: { maxBytes: 300 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'], label: 'A imagem de compartilhamento' },
} as const;
export type SpecialImage = keyof typeof SPECIAL_LIMITS;
export const SPECIAL_IMAGES: SpecialImage[] = ['hero', 'og'];
const IMAGE_COLUMN: Record<SpecialImage, 'hero_image_url' | 'og_image'> = { hero: 'hero_image_url', og: 'og_image' };

/** Devolve o arquivo reconhecido ou a mensagem de erro para mostrar ao editor. */
export function checkSpecialMedia(kind: SpecialImage, bytes: Uint8Array): { ok: true; file: Sniffed } | { ok: false; error: string } {
  const rule = SPECIAL_LIMITS[kind];
  if (bytes.length > rule.maxBytes) return { ok: false, error: `${rule.label} deve ter no máximo ${rule.maxBytes / 1024} KB.` };
  const file = sniff(bytes);
  if (!file || !(rule.types as readonly string[]).includes(file.type)) return { ok: false, error: `${rule.label} deve ser um JPG, PNG ou WebP válido.` };
  if (kind === 'og' && (file.width !== OG_WIDTH || file.height !== OG_HEIGHT)) {
    return { ok: false, error: `A imagem de compartilhamento deve ter exatamente ${OG_WIDTH}×${OG_HEIGHT} px (esta tem ${file.width}×${file.height}).` };
  }
  if (kind === 'hero' && file.width < HERO_MIN_WIDTH) return { ok: false, error: `A imagem do topo deve ter pelo menos ${HERO_MIN_WIDTH} px de largura.` };
  return { ok: true, file };
}

/** Chave no R2: o hash do conteúdo entra no nome, então a URL muda quando a imagem muda e pode ser cacheada para sempre. */
export async function specialMediaKey(slug: string, kind: SpecialImage, bytes: Uint8Array, ext: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hash = Array.from(digest.slice(0, 5), v => v.toString(16).padStart(2, '0')).join('');
  return `${SPECIAL_BUCKET_DIR}${fileSlug(slug)}-${kind}-${hash}.${ext}`;
}
export const specialMediaUrl = (key: string) => SPECIAL_MEDIA_PREFIX + key.slice(SPECIAL_BUCKET_DIR.length);
export const specialKeyFromUrl = (url: string | null | undefined) =>
  url && url.startsWith(SPECIAL_MEDIA_PREFIX) ? SPECIAL_BUCKET_DIR + url.slice(SPECIAL_MEDIA_PREFIX.length) : null;

/* ------------------------------------------------------- config e ids */

export const NOTE_MAX = 500, GROUP_NAME_MAX = 80, ITEM_NAME_MAX = 120, ITEM_DESCRIPTION_MAX = 300;
export type SpecialItem = { id: string; name: string; description: string; product_id: string | null };
export type SpecialGroup = { id: string; name: string; items: SpecialItem[] };
export type ShoppingListConfig = { note: string; groups: SpecialGroup[] };

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
/** Id curto e estável de grupo/item. Gerado uma vez: renomear, reordenar ou trocar a publicação nunca o muda. */
export function newId(prefix: 'g' | 'i', taken: Set<string> = new Set()): string {
  for (let attempt = 0; ; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(5));
    const id = prefix + '_' + Array.from(bytes, b => b.toString(36).padStart(2, '0')).join('').slice(0, 6);
    if (!taken.has(id)) { taken.add(id); return id; }
    if (attempt > 50) { const fallback = `${prefix}_${Date.now().toString(36)}${attempt}`; taken.add(fallback); return fallback; }
  }
}
const keepId = (value: unknown, prefix: 'g' | 'i', taken: Set<string>): string => {
  const id = typeof value === 'string' ? value.trim() : '';
  if (id && ID_RE.test(id) && !taken.has(id)) { taken.add(id); return id; }
  return newId(prefix, taken);
};
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const safeJson = (raw: string): unknown => { try { return JSON.parse(raw); } catch { return null; } };

/** Lê a config gravada sem nunca lançar: JSON inválido, formato estranho ou campos faltando viram config vazia/limpa. */
export function parseShoppingList(raw: unknown): ShoppingListConfig {
  const source = typeof raw === 'string' ? safeJson(raw) : raw;
  const obj = source && typeof source === 'object' && !Array.isArray(source) ? source as Record<string, unknown> : {};
  const taken = new Set<string>(), groups: SpecialGroup[] = [];
  for (const rawGroup of Array.isArray(obj.groups) ? obj.groups : []) {
    if (!rawGroup || typeof rawGroup !== 'object' || Array.isArray(rawGroup)) continue;
    const group = rawGroup as Record<string, unknown>;
    const id = keepId(group.id, 'g', taken), items: SpecialItem[] = [];
    for (const rawItem of Array.isArray(group.items) ? group.items : []) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
      const item = rawItem as Record<string, unknown>;
      const name = text(item.name, ITEM_NAME_MAX);
      if (!name) continue; // item sem nome não tem como aparecer no site
      const productId = typeof item.product_id === 'string' ? item.product_id.trim().slice(0, 120) : '';
      items.push({ id: keepId(item.id, 'i', taken), name, description: text(item.description, ITEM_DESCRIPTION_MAX), product_id: productId || null });
    }
    groups.push({ id, name: text(group.name, GROUP_NAME_MAX), items });
  }
  return { note: text(obj.note, NOTE_MAX), groups };
}

export function serializeShoppingList(config: ShoppingListConfig): string {
  return JSON.stringify({
    note: config.note,
    groups: config.groups.map(g => ({
      id: g.id, name: g.name,
      items: g.items.map(i => ({ id: i.id, name: i.name, ...(i.description ? { description: i.description } : {}), ...(i.product_id ? { product_id: i.product_id } : {}) })),
    })),
  });
}

/** Move o elemento de id `id` uma posição para cima (-1) ou para baixo (1). Devolve uma lista nova com os MESMOS objetos. */
export function moveById<T extends { id: string }>(list: T[], id: string, direction: -1 | 1): T[] {
  const index = list.findIndex(entry => entry.id === id), target = index + direction;
  if (index < 0 || target < 0 || target >= list.length) return list;
  const next = list.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/* ----------------------------------------------------- tipos de componente */

export type OfferRow = {
  product_id: string; slug: string; name: string; picture: string | null; price: number | null; full_price: number | null;
  store_name: string | null; offer_status: string | null; expired_at: string | null; last_checked_at: string | null;
};
export type RenderContext = { pageId: number; componentId: number; offers: Map<string, OfferRow>; now: Date };
export type ApplyResult = { config: unknown } | { error: string } | null;

/** Registro de tipos de componente: um tipo novo é uma entrada aqui, sem mexer nas telas nem no banco. */
export type ComponentKind = {
  label: string;
  hint: string;
  blank(): unknown;
  parse(raw: unknown): unknown;
  serialize(config: unknown): string;
  items(config: unknown): SpecialItem[];
  /** Devolve a config nova, uma mensagem de erro, ou null quando a ação não é deste tipo. */
  apply(config: unknown, action: string, values: Record<string, string>): ApplyResult;
  render(config: unknown, ctx: RenderContext): string;
};

/** Ações da lista de compras. `values.product_id` já vem resolvido pelo servidor (a busca no catálogo é feita antes). */
export function applyShoppingList(config: ShoppingListConfig, action: string, values: Record<string, string>): ApplyResult {
  const taken = new Set<string>([...config.groups.map(g => g.id), ...config.groups.flatMap(g => g.items.map(i => i.id))]);
  const groupId = String(values.group_id || ''), itemId = String(values.item_id || '');
  const direction: -1 | 1 = values.direcao === '-1' ? -1 : 1;
  const name = text(values.name, Math.max(ITEM_NAME_MAX, GROUP_NAME_MAX));
  const productId = String(values.product_id || '').trim();
  const groupIndex = config.groups.findIndex(g => g.id === groupId);
  const ownerIndex = itemId ? config.groups.findIndex(g => g.items.some(i => i.id === itemId)) : -1;

  switch (action) {
    case 'nota':
      return { config: { ...config, note: text(values.note, NOTE_MAX) } };
    case 'grupo-adicionar': {
      const groupName = name.slice(0, GROUP_NAME_MAX);
      if (!groupName) return { error: 'Dê um nome ao grupo (ex.: "Cadernos e papéis").' };
      return { config: { ...config, groups: [...config.groups, { id: newId('g', taken), name: groupName, items: [] }] } };
    }
    case 'grupo-renomear': {
      if (groupIndex < 0) return { error: 'Grupo não encontrado.' };
      const groupName = name.slice(0, GROUP_NAME_MAX);
      if (!groupName) return { error: 'O nome do grupo não pode ficar vazio.' };
      const groups = config.groups.slice();
      groups[groupIndex] = { ...groups[groupIndex], name: groupName }; // id preservado
      return { config: { ...config, groups } };
    }
    case 'grupo-mover':
      if (groupIndex < 0) return { error: 'Grupo não encontrado.' };
      return { config: { ...config, groups: moveById(config.groups, groupId, direction) } };
    case 'grupo-remover':
      if (groupIndex < 0) return { error: 'Grupo não encontrado.' };
      return { config: { ...config, groups: config.groups.filter(g => g.id !== groupId) } };
    case 'item-adicionar': {
      if (groupIndex < 0) return { error: 'Escolha um grupo para o item.' };
      const itemName = (name || text(values.product_name, ITEM_NAME_MAX)).slice(0, ITEM_NAME_MAX);
      if (!itemName) return { error: 'Informe o nome curto do item.' };
      const groups = config.groups.slice();
      const item: SpecialItem = { id: newId('i', taken), name: itemName, description: text(values.description, ITEM_DESCRIPTION_MAX), product_id: productId || null };
      groups[groupIndex] = { ...groups[groupIndex], items: [...groups[groupIndex].items, item] };
      return { config: { ...config, groups } };
    }
    case 'item-salvar': {
      if (ownerIndex < 0) return { error: 'Item não encontrado.' };
      const itemName = name.slice(0, ITEM_NAME_MAX);
      if (!itemName) return { error: 'O nome curto do item é obrigatório.' };
      return { config: { ...config, groups: replaceItem(config.groups, ownerIndex, itemId, item => ({ ...item, name: itemName, description: text(values.description, ITEM_DESCRIPTION_MAX) })) } };
    }
    case 'item-vincular': {
      if (ownerIndex < 0) return { error: 'Item não encontrado.' };
      if (!productId) return { error: 'Informe o endereço /promocao/<slug> ou escolha uma publicação na busca.' };
      // Trocar a publicação mantém id, nome e descrição do item.
      return { config: { ...config, groups: replaceItem(config.groups, ownerIndex, itemId, item => ({ ...item, product_id: productId })) } };
    }
    case 'item-desvincular':
      if (ownerIndex < 0) return { error: 'Item não encontrado.' };
      return { config: { ...config, groups: replaceItem(config.groups, ownerIndex, itemId, item => ({ ...item, product_id: null })) } };
    case 'item-mover': {
      if (ownerIndex < 0) return { error: 'Item não encontrado.' };
      const groups = config.groups.slice();
      groups[ownerIndex] = { ...groups[ownerIndex], items: moveById(groups[ownerIndex].items, itemId, direction) };
      return { config: { ...config, groups } };
    }
    case 'item-remover': {
      if (ownerIndex < 0) return { error: 'Item não encontrado.' };
      const groups = config.groups.slice();
      groups[ownerIndex] = { ...groups[ownerIndex], items: groups[ownerIndex].items.filter(i => i.id !== itemId) };
      return { config: { ...config, groups } };
    }
    default:
      return null;
  }
}
const replaceItem = (groups: SpecialGroup[], groupIndex: number, itemId: string, change: (item: SpecialItem) => SpecialItem): SpecialGroup[] => {
  const next = groups.slice();
  next[groupIndex] = { ...next[groupIndex], items: next[groupIndex].items.map(item => (item.id === itemId ? change(item) : item)) };
  return next;
};

export const COMPONENT_KINDS: Record<string, ComponentKind> = {
  shopping_list: {
    label: 'Lista de compras',
    hint: 'Grupos de itens com "já tenho" no site. Cada item pode apontar para uma publicação do catálogo.',
    blank: () => ({ note: '', groups: [] } satisfies ShoppingListConfig),
    parse: raw => parseShoppingList(raw),
    serialize: config => serializeShoppingList(config as ShoppingListConfig),
    items: config => (config as ShoppingListConfig).groups.flatMap(g => g.items),
    apply: (config, action, values) => applyShoppingList(config as ShoppingListConfig, action, values),
    render: (config, ctx) => renderShoppingList(config as ShoppingListConfig, ctx),
  },
};
export const componentKind = (type: string): ComponentKind | null => Object.prototype.hasOwnProperty.call(COMPONENT_KINDS, type) ? COMPONENT_KINDS[type] : null;

/* ------------------------------------------------------------ publicação */

export type PublishInput = { title: string; slug: string; description: string | null; items: number };
/** O que falta para publicar. Lista vazia = pode publicar. */
export function publishProblems(page: PublishInput): string[] {
  const problems: string[] = [];
  if (!String(page.title || '').trim()) problems.push('Informe o título (H1) da página.');
  if (!isValidSlug(String(page.slug || ''))) problems.push('Informe um endereço (slug) válido, como "volta-as-aulas".');
  if (!String(page.description || '').trim()) problems.push('Escreva a descrição do topo.');
  if (!page.items) problems.push('Adicione ao menos 1 item em algum grupo.');
  return problems;
}

/* ------------------------------------------------------------------ dados */

type PageRow = {
  id: number; slug: string; status: string; label: string | null; title: string; description: string | null; notice: string | null;
  hero_image_url: string | null; hero_image_alt: string | null; background_color: string | null; seo_title: string | null; seo_description: string | null;
  og_title: string | null; og_description: string | null; og_image: string | null; preview_token: string; published_at: string | null; created_at: string; updated_at: string;
};
type ComponentRow = { id: number; page_id: number; type: string; position: number; config: string };
const PAGE_COLUMNS = 'id,slug,status,label,title,description,notice,hero_image_url,hero_image_alt,background_color,seo_title,seo_description,og_title,og_description,og_image,preview_token,published_at,created_at,updated_at';
// Preço, nome e foto vêm de `products` (como em dispatch.ts e como o site mostra na página da oferta);
// de `publishings` saem só o estado e as datas da publicação atual apontada por catalog_latest.
const OFFER_SELECT = `SELECT cl.product_id AS product_id,cl.slug AS slug,p.name AS name,COALESCE(p.picture,'') AS picture,p.discounted_price AS price,COALESCE(p.full_price,0) AS full_price,s.name AS store_name,COALESCE(cl.offer_status,pb.offer_status) AS offer_status,pb.expired_at AS expired_at,COALESCE(pb.last_checked_at,cl.publish_on) AS last_checked_at FROM catalog_latest cl JOIN publishings pb ON pb.id=cl.publishing_id JOIN products p ON p.id=cl.product_id LEFT JOIN stores s ON s.id=cl.store_id WHERE p.deleted_at IS NULL`;

async function loadOffers(env: Env, ids: string[]): Promise<Map<string, OfferRow>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const offers = new Map<string, OfferRow>();
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const rows = await env.CATALOG_DB.prepare(`${OFFER_SELECT} AND cl.product_id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all<OfferRow>();
    for (const row of rows.results) offers.set(String(row.product_id), row);
  }
  return offers;
}

const componentItems = (row: ComponentRow): SpecialItem[] => {
  const kind = componentKind(row.type);
  return kind ? kind.items(kind.parse(row.config)) : [];
};
const missingOffers = (items: SpecialItem[], offers: Map<string, OfferRow>, now: Date) =>
  items.filter(item => !item.product_id || !offers.has(item.product_id) || offerState(offers.get(item.product_id)!, now) === 'expired').length;

/* ------------------------------------------------------------------ telas */

const CSS = `
.sp-table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:14px;overflow:hidden}
.sp-table th,.sp-table td{padding:13px 16px;text-align:left;border-bottom:1px solid var(--line);font-size:13px;vertical-align:middle}
.sp-table th{background:#faf8fd;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#7a7286}
.sp-table tr:last-child td{border-bottom:0}.sp-table td strong{font-size:14px}
.sp-badge{display:inline-block;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:700;background:#f1edf8;color:#5b25af}
.sp-badge.live{background:#e7f6ed;color:#13693a}.sp-badge.warn{background:#fdf3e2;color:#8a5a06}.sp-badge.danger{background:#fdecec;color:#b42318}.sp-badge.muted{background:#f2f0f5;color:#6f687a}
.sp-form label,.sp-form fieldset{display:block;font-weight:650;margin:16px 0}
.sp-form fieldset{border:0;padding:0}.sp-form legend{padding:0;font-weight:800;font-size:15px}
.sp-form input[type=text],.sp-form input[type=url],.sp-form textarea,.sp-form select{width:100%;padding:10px 12px;border:1px solid #dcd6e3;border-radius:9px;font:inherit;font-weight:400;margin-top:6px;background:#fff}
.sp-form textarea{min-height:92px;resize:vertical}
.sp-form small{display:block;font-weight:400;color:#7d7589;margin-top:5px;font-size:12px}
.sp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 18px}
.sp-card{padding:20px;margin-bottom:16px}
.sp-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:12px}
.sp-head h2{margin:0;font-size:17px}
.sp-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.sp-actions form{display:inline}
.sp-mini{padding:7px 11px;border:1px solid var(--line);border-radius:8px;background:#fff;font:inherit;font-size:12px;font-weight:650;color:#4b4459;cursor:pointer}
.sp-mini:hover{border-color:#c9bde0}
.sp-mini.danger{color:#b42318;border-color:#f3c3c0}
.sp-group{border:1px solid var(--line);border-radius:12px;padding:14px;margin:12px 0;background:#fcfbfe}
.sp-group-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sp-group-bar input[name=name]{flex:1;min-width:200px;padding:9px 11px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}
.sp-item{display:flex;gap:14px;border:1px solid var(--line);border-radius:10px;background:#fff;padding:12px;margin-top:10px}
.sp-item.alert{border-color:#f3c3c0;background:#fffafa}
.sp-item img{width:62px;height:62px;object-fit:contain;border-radius:8px;border:1px solid var(--line);background:#fff;flex:none}
.sp-item .sp-body{flex:1;min-width:0}
.sp-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.sp-row input[type=text]{flex:1;min-width:170px;padding:9px 11px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}
.sp-offer{font-size:12px;color:#6f687a;margin:6px 0 0}
.sp-new{border:1px dashed #cfc5e2;border-radius:10px;padding:12px;margin-top:12px;background:#fff}
.sp-new .sp-row{margin-bottom:8px}
.sp-media{display:flex;gap:14px;align-items:center;flex-wrap:wrap}
.sp-media img{max-width:260px;max-height:130px;border:1px solid var(--line);border-radius:10px;background:#fff}
.sp-error,.sp-warn{border-left:4px solid #b42318;padding:16px 18px;margin-bottom:16px}
.sp-warn{border-left-color:#c2831a}
.sp-error ul,.sp-warn ul{margin:8px 0 0 18px;padding:0}
.sp-results{display:grid;gap:6px;margin-top:8px}
.sp-results button{display:flex;gap:10px;align-items:center;text-align:left;width:100%;padding:8px;border:1px solid var(--line);border-radius:9px;background:#fff;font:inherit;cursor:pointer}
.sp-results img{width:38px;height:38px;object-fit:contain}
.sp-empty{padding:28px;text-align:center;color:#7d7589}
`;

const wrap = (content: string, title: string) => adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | DescontoBom Manager</title><style>${CSS}</style></head><body><header></header><main>${content}<script src="/especiais.js" defer></script></main></body></html>`, 'specials');
const redirect = (location: string) => new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
const money = (value: number | null) => (value == null || Number.isNaN(Number(value)) ? '' : Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const when = (iso: string | null) => { const date = iso ? new Date(String(iso).replace(' ', 'T')) : null; return date && !Number.isNaN(date.getTime()) ? date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—'; };
const mediaSrc = (url: string | null) => (url ? (url.startsWith('/') ? SITE + url : url) : '');
const previewUrl = (page: PageRow) => `${SITE}/especiais/${encodeURIComponent(page.slug)}?previa=${encodeURIComponent(page.preview_token)}`;
const MISSING_MIGRATION_HTML = '<div class="page-heading"><div><div class="page-kicker">Site</div><h1>Especiais</h1></div></div><div class="card sp-error"><strong>Falta aplicar a migração das páginas especiais.</strong><p>A migração <code>0008_special_pages.sql</code> roda no próximo deploy do Manager. Para aplicar agora: <code>npx wrangler d1 migrations apply descontobom-catalogo-mongo-2025 --remote</code> na pasta do backoffice.</p></div>';

function offerSummary(item: SpecialItem, offers: Map<string, OfferRow>, now: Date): { badge: string; detail: string; alert: boolean; picture: string | null } {
  if (!item.product_id) return { badge: '<span class="sp-badge muted">Sem publicação</span>', detail: 'Item livre: aparece no site sem link para uma oferta.', alert: false, picture: null };
  const offer = offers.get(item.product_id);
  if (!offer) return { badge: '<span class="sp-badge danger">Publicação removida do catálogo</span>', detail: `Nenhuma publicação atual para o produto <code>${esc(item.product_id)}</code>. Vincule outra publicação.`, alert: true, picture: null };
  const state = offerState(offer, now);
  const badgeClass = state === 'active' ? 'live' : state === 'stale' ? 'warn' : 'danger';
  const detail = `<a href="${SITE}/promocao/${encodeURIComponent(offer.slug)}" target="_blank" rel="noopener">${esc(offer.name)}</a>${offer.store_name ? ` · ${esc(offer.store_name)}` : ''}${offer.price != null ? ` · <strong>${esc(money(offer.price))}</strong>` : ''}`;
  return { badge: `<span class="sp-badge ${badgeClass}">${OFFER_STATE_LABEL[state]}</span>`, detail, alert: state === 'expired', picture: offer.picture };
}

function renderShoppingList(config: ShoppingListConfig, ctx: RenderContext): string {
  const hidden = `<input type="hidden" name="component_id" value="${ctx.componentId}">`;
  const groups = config.groups.map((group, index) => {
    const items = group.items.map(item => {
      const summary = offerSummary(item, ctx.offers, ctx.now);
      return `<div class="sp-item${summary.alert ? ' alert' : ''}">${summary.picture ? `<img src="${esc(summary.picture)}" alt="" loading="lazy">` : ''}<div class="sp-body">
<form method="post" class="sp-row">${hidden}<input type="hidden" name="acao" value="item-salvar"><input type="hidden" name="item_id" value="${esc(item.id)}">
<input type="text" name="name" value="${esc(item.name)}" maxlength="${ITEM_NAME_MAX}" required aria-label="Nome curto do item">
<input type="text" name="description" value="${esc(item.description)}" maxlength="${ITEM_DESCRIPTION_MAX}" placeholder="Descrição (opcional)" aria-label="Descrição do item">
<button class="sp-mini">Salvar item</button></form>
<p class="sp-offer">${summary.badge} ${summary.detail}</p>
<div class="sp-row" style="margin-top:8px">
<form method="post" class="sp-row sp-search" data-search="${ctx.pageId}" style="flex:1">${hidden}<input type="hidden" name="acao" value="item-vincular"><input type="hidden" name="item_id" value="${esc(item.id)}"><input type="hidden" name="product_id" value="" data-search-id>
<input type="text" name="promocao" placeholder="Buscar por nome ou colar /promocao/&lt;slug&gt;" aria-label="Trocar a publicação do item" data-search-input>
<button type="button" class="sp-mini" data-search-go hidden>Buscar</button><button class="sp-mini">${item.product_id ? 'Trocar publicação' : 'Vincular publicação'}</button>
<div class="sp-results" data-search-results hidden></div></form>
${item.product_id ? `<form method="post">${hidden}<input type="hidden" name="acao" value="item-desvincular"><input type="hidden" name="item_id" value="${esc(item.id)}"><button class="sp-mini">Desvincular</button></form>` : ''}
<form method="post">${hidden}<input type="hidden" name="acao" value="item-mover"><input type="hidden" name="item_id" value="${esc(item.id)}"><input type="hidden" name="direcao" value="-1"><button class="sp-mini" title="Subir item" aria-label="Subir item">↑</button></form>
<form method="post">${hidden}<input type="hidden" name="acao" value="item-mover"><input type="hidden" name="item_id" value="${esc(item.id)}"><input type="hidden" name="direcao" value="1"><button class="sp-mini" title="Descer item" aria-label="Descer item">↓</button></form>
<form method="post" data-confirm="Remover o item “${esc(item.name)}”?">${hidden}<input type="hidden" name="acao" value="item-remover"><input type="hidden" name="item_id" value="${esc(item.id)}"><button class="sp-mini danger">Excluir</button></form>
</div></div></div>`;
    }).join('');
    return `<section class="sp-group"><div class="sp-group-bar">
<form method="post" class="sp-group-bar" style="flex:1">${hidden}<input type="hidden" name="acao" value="grupo-renomear"><input type="hidden" name="group_id" value="${esc(group.id)}">
<input type="text" name="name" value="${esc(group.name)}" maxlength="${GROUP_NAME_MAX}" required aria-label="Nome do grupo"><button class="sp-mini">Renomear</button></form>
<form method="post">${hidden}<input type="hidden" name="acao" value="grupo-mover"><input type="hidden" name="group_id" value="${esc(group.id)}"><input type="hidden" name="direcao" value="-1"><button class="sp-mini"${index === 0 ? ' disabled' : ''} title="Subir grupo" aria-label="Subir grupo">↑</button></form>
<form method="post">${hidden}<input type="hidden" name="acao" value="grupo-mover"><input type="hidden" name="group_id" value="${esc(group.id)}"><input type="hidden" name="direcao" value="1"><button class="sp-mini"${index === config.groups.length - 1 ? ' disabled' : ''} title="Descer grupo" aria-label="Descer grupo">↓</button></form>
<form method="post" data-confirm="Excluir o grupo “${esc(group.name)}” e seus ${group.items.length} item(ns)?">${hidden}<input type="hidden" name="acao" value="grupo-remover"><input type="hidden" name="group_id" value="${esc(group.id)}"><button class="sp-mini danger">Excluir grupo</button></form>
</div>${items}
<form method="post" class="sp-new sp-search" data-search="${ctx.pageId}">${hidden}<input type="hidden" name="acao" value="item-adicionar"><input type="hidden" name="group_id" value="${esc(group.id)}"><input type="hidden" name="product_id" value="" data-search-id>
<div class="sp-row"><input type="text" name="name" maxlength="${ITEM_NAME_MAX}" placeholder="Nome curto do item" aria-label="Nome curto do novo item" data-search-name><input type="text" name="description" maxlength="${ITEM_DESCRIPTION_MAX}" placeholder="Descrição (opcional)" aria-label="Descrição do novo item"></div>
<div class="sp-row"><input type="text" name="promocao" placeholder="Publicação: buscar por nome ou colar /promocao/&lt;slug&gt; (opcional)" aria-label="Publicação do novo item" data-search-input><button type="button" class="sp-mini" data-search-go hidden>Buscar</button><button class="sp-mini">Adicionar item</button></div>
<div class="sp-results" data-search-results hidden></div></form></section>`;
  }).join('');
  return `<form method="post" class="sp-row">${hidden}<input type="hidden" name="acao" value="nota"><input type="text" name="note" value="${esc(config.note)}" maxlength="${NOTE_MAX}" placeholder="De onde vem esta lista (vazio = a seção some no site)" aria-label="Nota da lista"><button class="sp-mini">Salvar nota</button></form>
${groups || '<p class="sp-empty">Nenhum grupo ainda. Crie o primeiro abaixo.</p>'}
<form method="post" class="sp-row" style="margin-top:14px">${hidden}<input type="hidden" name="acao" value="grupo-adicionar"><input type="text" name="name" maxlength="${GROUP_NAME_MAX}" placeholder="Nome do novo grupo" required aria-label="Nome do novo grupo"><button class="sp-mini">Criar grupo</button></form>`;
}

function imageField(kind: SpecialImage, current: string | null, enabled: boolean): string {
  const rule = SPECIAL_LIMITS[kind];
  const hint = kind === 'hero'
    ? `JPG, PNG ou WebP, pelo menos ${HERO_MIN_WIDTH} px de largura, até ${rule.maxBytes / 1024} KB.`
    : `JPG, PNG ou WebP com exatamente ${OG_WIDTH}×${OG_HEIGHT} px, até ${rule.maxBytes / 1024} KB. É a imagem que aparece ao compartilhar o link.`;
  return `<fieldset><legend>${kind === 'hero' ? 'Imagem do topo' : 'Imagem de compartilhamento (og:image)'}</legend><div class="sp-media">${current ? `<img src="${esc(mediaSrc(current))}" alt="Imagem atual">` : ''}<input type="file" name="${kind}" accept="${rule.types.join(',')}"${enabled ? '' : ' disabled'}></div>${current ? `<small><label style="display:inline;font-weight:400;margin:0"><input type="checkbox" name="remover_${kind}" value="1"> Remover esta imagem</label></small>` : ''}<small>${hint}${enabled ? '' : ' Uploads indisponíveis: o bucket de mídia ainda não está ligado a este Manager.'}</small></fieldset>`;
}

type EditorNotices = { error?: string; problems?: string[]; warning?: string; success?: string };
function editorPage(page: PageRow, components: ComponentRow[], offers: Map<string, OfferRow>, uploads: boolean, notices: EditorNotices, now: Date): string {
  const published = page.status === 'published';
  const items = components.flatMap(componentItems);
  const broken = missingOffers(items, offers, now);
  const notice = [
    notices.success ? `<div class="card success">${esc(notices.success)}</div>` : '',
    notices.warning || '',
    notices.error ? `<div class="card sp-error"><strong>${esc(notices.error)}</strong></div>` : '',
    notices.problems?.length ? `<div class="card sp-error"><strong>Faltam dados para publicar.</strong><ul>${notices.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul><p>A verificação usa o que já está salvo: clique em “Salvar alterações” antes de publicar.</p></div>` : '',
  ].join('');
  const blocks = components.map((row, index) => {
    const kind = componentKind(row.type);
    const body = kind
      ? kind.render(kind.parse(row.config), { pageId: page.id, componentId: row.id, offers, now })
      : `<p class="sp-empty">Tipo de componente desconhecido (<code>${esc(row.type)}</code>). Esta versão do Manager não sabe editá-lo; o conteúdo foi preservado.</p>`;
    return `<section class="card sp-card" id="c${row.id}"><div class="sp-head"><div><h2>${esc(kind?.label || row.type)}</h2><small class="muted">${esc(kind?.hint || '')}</small></div><div class="sp-actions">
<form method="post"><input type="hidden" name="acao" value="componente-mover"><input type="hidden" name="component_id" value="${row.id}"><input type="hidden" name="direcao" value="-1"><button class="sp-mini"${index === 0 ? ' disabled' : ''} title="Subir componente" aria-label="Subir componente">↑</button></form>
<form method="post"><input type="hidden" name="acao" value="componente-mover"><input type="hidden" name="component_id" value="${row.id}"><input type="hidden" name="direcao" value="1"><button class="sp-mini"${index === components.length - 1 ? ' disabled' : ''} title="Descer componente" aria-label="Descer componente">↓</button></form>
<form method="post" data-confirm="Remover este componente e todo o seu conteúdo?"><input type="hidden" name="acao" value="componente-remover"><input type="hidden" name="component_id" value="${row.id}"><button class="sp-mini danger">Remover</button></form>
</div></div>${body}</section>`;
  }).join('');
  const addComponent = Object.entries(COMPONENT_KINDS).map(([type, kind]) => `<form method="post"><input type="hidden" name="acao" value="componente-adicionar"><input type="hidden" name="tipo" value="${esc(type)}"><button class="sp-mini">+ ${esc(kind.label)}</button></form>`).join('');
  return `<a class="back-link" href="/especiais">← Voltar para os especiais</a>
<div class="page-heading"><div><div class="page-kicker">Página especial</div><h1>${esc(page.title || 'Novo especial')}</h1>
<p>${published ? `Publicada em <a href="${SITE}/especiais/${esc(page.slug)}" target="_blank" rel="noopener">${SITE}/especiais/${esc(page.slug)}</a>` : 'Rascunho: só aparece no site pelo link de prévia.'} · ${items.length} item(ns)${broken ? ` · <strong>${broken} sem oferta ativa</strong>` : ''} · atualizada em ${esc(when(page.updated_at))}</p></div>
<div class="sp-actions">
<a class="button" href="${esc(previewUrl(page))}" target="_blank" rel="noopener">Abrir prévia ↗</a>
${published
      ? '<form method="post"><input type="hidden" name="acao" value="rascunho"><button class="sp-mini">Voltar para rascunho</button></form>'
      : '<form method="post"><input type="hidden" name="acao" value="publicar"><button class="primary-link" style="border:0;font:inherit;cursor:pointer">Publicar</button></form>'}
</div></div>
${notice}
<form class="card sp-card sp-form" method="post" enctype="multipart/form-data">
<input type="hidden" name="acao" value="salvar">
<fieldset><legend>Dados da página</legend><div class="sp-grid">
<label>Título (H1)<input type="text" name="title" maxlength="120" value="${esc(page.title)}" placeholder="Volta às aulas sem susto"></label>
<label>Endereço (slug)<input type="text" name="slug" maxlength="${SLUG_MAX}" value="${esc(page.slug)}"><small>/especiais/&lt;slug&gt;. ${published ? 'Trocar o endereço de uma página publicada quebra o link antigo; o Manager pede confirmação.' : 'Letras minúsculas, números e hífens.'}</small></label>
</div>
<label>Etiqueta<input type="text" name="label" maxlength="40" value="${esc(page.label)}" placeholder="Especial"><small>Texto pequeno acima do título.</small></label>
<label>Descrição<textarea name="description" maxlength="600" placeholder="Explique para que serve a página.">${esc(page.description)}</textarea></label>
<label>Aviso<textarea name="notice" maxlength="300" placeholder="Página independente, sem vínculo com a escola.">${esc(page.notice)}</textarea></label>
</fieldset>
<fieldset><legend>Imagens</legend>
${imageField('hero', page.hero_image_url, uploads)}
<label>Texto alternativo da imagem do topo<input type="text" name="hero_image_alt" maxlength="160" value="${esc(page.hero_image_alt)}"></label>
<label>Cor de fundo<input type="text" name="background_color" maxlength="7" pattern="#[0-9a-fA-F]{6}" value="${esc(page.background_color)}" placeholder="#F4F0FE"><small>Formato #RRGGBB. Fundo da área da imagem do topo.</small></label>
</fieldset>
<fieldset><legend>Open Graph e SEO</legend><div class="sp-grid">
<label>Título SEO<input type="text" name="seo_title" maxlength="70" value="${esc(page.seo_title)}" placeholder="Vazio usa o título da página"></label>
<label>Título Open Graph<input type="text" name="og_title" maxlength="90" value="${esc(page.og_title)}"></label>
</div>
<label>Descrição SEO<textarea name="seo_description" maxlength="200">${esc(page.seo_description)}</textarea></label>
<label>Descrição Open Graph<textarea name="og_description" maxlength="200">${esc(page.og_description)}</textarea></label>
${imageField('og', page.og_image, uploads)}
</fieldset>
<button class="primary-link" style="border:0;font:inherit;cursor:pointer">Salvar alterações</button>
</form>
<div class="sp-head"><h2>Componentes</h2><div class="sp-actions">${addComponent}</div></div>
${blocks || '<div class="card sp-empty">Nenhum componente ainda. Adicione uma lista de compras para começar.</div>'}`;
}

async function listPage(env: Env, url: URL, headers: Record<string, string>): Promise<Response> {
  const [pages, components] = await Promise.all([
    env.CATALOG_DB.prepare('SELECT id,slug,status,title,updated_at FROM special_pages ORDER BY updated_at DESC').all<{ id: number; slug: string; status: string; title: string; updated_at: string }>(),
    env.CATALOG_DB.prepare('SELECT id,page_id,type,position,config FROM special_components ORDER BY page_id,position').all<ComponentRow>(),
  ]);
  const byPage = new Map<number, SpecialItem[]>();
  for (const row of components.results) byPage.set(row.page_id, [...(byPage.get(row.page_id) || []), ...componentItems(row)]);
  const offers = await loadOffers(env, Array.from(byPage.values()).flat().map(item => item.product_id || '').filter(Boolean));
  const now = new Date();
  const notice = url.searchParams.has('salvo') ? '<div class="card success">Página salva.</div>' : url.searchParams.has('publicado') ? '<div class="card success">Página publicada. O site atualiza em instantes.</div>' : '';
  const rows = pages.results.map(page => {
    const items = byPage.get(page.id) || [], broken = missingOffers(items, offers, now);
    return `<tr><td><strong>${esc(page.title || 'Sem título')}</strong></td><td><code>/especiais/${esc(page.slug)}</code></td>
<td>${page.status === 'published' ? '<span class="sp-badge live">Publicada</span>' : '<span class="sp-badge muted">Rascunho</span>'}</td>
<td>${esc(when(page.updated_at))}</td>
<td>${broken ? `<span class="sp-badge danger">${broken} de ${items.length}</span>` : `<span class="sp-badge">0 de ${items.length}</span>`}</td>
<td style="text-align:right"><a class="sp-mini" href="/especiais/${page.id}" style="text-decoration:none">Editar</a></td></tr>`;
  }).join('');
  return new Response(wrap(`<div class="page-heading"><div><div class="page-kicker">Site</div><h1>Especiais</h1><p>Páginas temáticas em <code>${SITE}/especiais/&lt;slug&gt;</code>, montadas com componentes. Rascunhos só aparecem pelo link de prévia.</p></div>
<form method="post" action="/especiais"><input type="hidden" name="acao" value="novo"><button class="primary-link" style="border:0;font:inherit;cursor:pointer">Novo especial</button></form></div>
${notice}
${pages.results.length
      ? `<table class="sp-table"><thead><tr><th>Título</th><th>Endereço</th><th>Status</th><th>Atualizada</th><th>Itens sem oferta ativa</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      : '<div class="card sp-empty">Nenhuma página especial ainda. Clique em “Novo especial”.</div>'}`, 'Especiais'), { headers });
}

async function createPage(env: Env): Promise<Response> {
  const now = new Date().toISOString();
  let slug = 'novo-especial';
  for (let n = 2; await env.CATALOG_DB.prepare('SELECT 1 FROM special_pages WHERE slug=?').bind(slug).first(); n++) slug = `novo-especial-${n}`;
  const result = await env.CATALOG_DB.prepare("INSERT INTO special_pages(slug,status,title,preview_token,created_at,updated_at) VALUES(?,'draft','',?,?,?)")
    .bind(slug, crypto.randomUUID(), now, now).run();
  return redirect(`/especiais/${result.meta.last_row_id}`);
}

/* ------------------------------------------------------------- gravação */

async function loadPage(env: Env, id: number) {
  const [page, components] = await Promise.all([
    env.CATALOG_DB.prepare(`SELECT ${PAGE_COLUMNS} FROM special_pages WHERE id=?`).bind(id).first<PageRow>(),
    env.CATALOG_DB.prepare('SELECT id,page_id,type,position,config FROM special_components WHERE page_id=? ORDER BY position,id').bind(id).all<ComponentRow>(),
  ]);
  return { page, components: components.results };
}

async function renderEditor(env: Env, page: PageRow, components: ComponentRow[], notices: EditorNotices, headers: Record<string, string>, status = 200): Promise<Response> {
  const offers = await loadOffers(env, components.flatMap(componentItems).map(item => item.product_id || ''));
  return new Response(wrap(editorPage(page, components, offers, !!env.CATEGORY_MEDIA, notices, new Date()), page.title || 'Especial'), { status, headers });
}

const str = (form: FormData, field: string, max: number) => String(form.get(field) ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const HEX = /^#[0-9a-fA-F]{6}$/;

async function storeImage(env: Env, slug: string, kind: SpecialImage, file: File): Promise<{ url: string } | { error: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer()), checked = checkSpecialMedia(kind, bytes);
  if (!checked.ok) return { error: checked.error };
  const key = await specialMediaKey(slug, kind, bytes, checked.file.ext);
  await env.CATEGORY_MEDIA!.put(key, bytes, { httpMetadata: { contentType: checked.file.type } });
  return { url: specialMediaUrl(key) };
}

async function savePage(env: Env, page: PageRow, components: ComponentRow[], form: FormData, headers: Record<string, string>): Promise<Response> {
  const title = str(form, 'title', 120);
  const slug = normalizeSlug(str(form, 'slug', SLUG_MAX));
  const background = str(form, 'background_color', 7).toUpperCase();
  const fail = (message: string, status = 400) => renderEditor(env, page, components, { error: message }, headers, status);
  if (!slug) return fail('Informe o endereço (slug) da página.');
  if (!isValidSlug(slug)) return fail('Endereço inválido. Use letras minúsculas, números e hífens.');
  if (background && !HEX.test(background)) return fail('Cor de fundo inválida. Use o formato #RRGGBB.');
  if (await env.CATALOG_DB.prepare('SELECT 1 FROM special_pages WHERE slug=? AND id<>?').bind(slug, page.id).first()) return fail('Já existe uma página especial com este endereço.', 409);

  // Página publicada + endereço novo: grava o resto agora e pede confirmação explícita para trocar o link.
  const needsSlugConfirmation = page.status === 'published' && slug !== page.slug && form.get('confirmar_slug') !== '1';
  const nextSlug = needsSlugConfirmation ? page.slug : slug;

  const images: Record<SpecialImage, string | null> = { hero: page.hero_image_url, og: page.og_image }, obsolete: string[] = [];
  for (const kind of SPECIAL_IMAGES) {
    const file = form.get(kind), remove = form.get(`remover_${kind}`) === '1', old = images[kind];
    if (file instanceof File && file.size > 0) {
      if (!env.CATEGORY_MEDIA) return fail('Uploads indisponíveis: o bucket de mídia ainda não está ligado a este Manager.', 503);
      const saved = await storeImage(env, nextSlug, kind, file);
      if ('error' in saved) return fail(saved.error);
      images[kind] = saved.url;
      if (old && old !== saved.url) obsolete.push(old);
    } else if (remove && old) { images[kind] = null; obsolete.push(old); }
  }

  const now = new Date().toISOString();
  await env.CATALOG_DB.prepare(`UPDATE special_pages SET slug=?,title=?,label=?,description=?,notice=?,hero_image_url=?,hero_image_alt=?,background_color=?,seo_title=?,seo_description=?,og_title=?,og_description=?,og_image=?,updated_at=? WHERE id=?`)
    .bind(nextSlug, title, str(form, 'label', 40) || null, str(form, 'description', 600) || null, str(form, 'notice', 300) || null,
      images.hero, str(form, 'hero_image_alt', 160) || null, background || null, str(form, 'seo_title', 70) || null, str(form, 'seo_description', 200) || null,
      str(form, 'og_title', 90) || null, str(form, 'og_description', 200) || null, images.og, now, page.id).run();
  if (env.CATEGORY_MEDIA) for (const old of obsolete) { const key = specialKeyFromUrl(old); if (key) await env.CATEGORY_MEDIA.delete(key).catch(e => console.error('Falha ao apagar mídia antiga do especial', key, e)); }

  if (!needsSlugConfirmation) return redirect(`/especiais/${page.id}?salvo=1`);
  const fresh = (await env.CATALOG_DB.prepare(`SELECT ${PAGE_COLUMNS} FROM special_pages WHERE id=?`).bind(page.id).first<PageRow>())!;
  const warning = `<div class="card sp-warn"><strong>Confirme a troca do endereço.</strong>
<p>O restante das alterações já foi salvo. Esta página está publicada em <code>/especiais/${esc(page.slug)}</code>; ao mudar para <code>/especiais/${esc(slug)}</code>, <strong>o link antigo deixa de funcionar</strong>: quem salvou ou compartilhou o endereço anterior vai ver a página de erro, e os buscadores levam dias para reindexar.</p>
<div class="sp-actions"><form method="post"><input type="hidden" name="acao" value="trocar-endereco"><input type="hidden" name="slug" value="${esc(slug)}"><input type="hidden" name="confirmar_slug" value="1"><button class="sp-mini danger">Trocar para /especiais/${esc(slug)}</button></form>
<a class="sp-mini" href="/especiais/${page.id}" style="text-decoration:none">Manter /especiais/${esc(page.slug)}</a></div></div>`;
  return renderEditor(env, fresh, components, { warning }, headers);
}

async function changeSlug(env: Env, page: PageRow, components: ComponentRow[], form: FormData, headers: Record<string, string>): Promise<Response> {
  const slug = normalizeSlug(str(form, 'slug', SLUG_MAX));
  if (!isValidSlug(slug)) return renderEditor(env, page, components, { error: 'Endereço inválido.' }, headers, 400);
  if (await env.CATALOG_DB.prepare('SELECT 1 FROM special_pages WHERE slug=? AND id<>?').bind(slug, page.id).first()) return renderEditor(env, page, components, { error: 'Já existe uma página especial com este endereço.' }, headers, 409);
  await env.CATALOG_DB.prepare('UPDATE special_pages SET slug=?,updated_at=? WHERE id=?').bind(slug, new Date().toISOString(), page.id).run();
  return redirect(`/especiais/${page.id}?salvo=1`);
}

/** product_id já pronto para a config: vem da busca (JS) ou do endereço /promocao/<slug> digitado. */
async function resolveProduct(env: Env, values: Record<string, string>): Promise<{ ok: true } | { error: string }> {
  const typed = String(values.promocao || '').trim();
  const chosen = String(values.product_id || '').trim();
  if (chosen) {
    const offer = await env.CATALOG_DB.prepare(`${OFFER_SELECT} AND cl.product_id=?`).bind(chosen).first<OfferRow>();
    if (!offer) return { error: 'Publicação não encontrada no catálogo. Busque novamente.' };
    values.product_name = offer.name;
    return { ok: true };
  }
  if (!typed) return { ok: true };
  const slug = parsePromotionSlug(typed);
  if (!slug) return { error: 'Endereço inválido. Use /promocao/<slug>, a URL completa do site ou só o slug.' };
  const offer = await env.CATALOG_DB.prepare(`${OFFER_SELECT} AND cl.slug=?`).bind(slug).first<OfferRow>();
  if (!offer) return { error: `Nenhuma publicação atual com o endereço /promocao/${slug}.` };
  values.product_id = String(offer.product_id);
  values.product_name = offer.name;
  return { ok: true };
}

/** Ações tratadas pelo tipo do componente (kind.apply) e as que antes precisam resolver uma publicação no catálogo. */
const COMPONENT_ACTIONS: Record<string, true> = { nota: true, 'grupo-adicionar': true, 'grupo-renomear': true, 'grupo-mover': true, 'grupo-remover': true, 'item-adicionar': true, 'item-salvar': true, 'item-vincular': true, 'item-desvincular': true, 'item-mover': true, 'item-remover': true };
const PRODUCT_ACTIONS: Record<string, true> = { 'item-adicionar': true, 'item-vincular': true };

async function componentAction(env: Env, page: PageRow, components: ComponentRow[], action: string, form: FormData, headers: Record<string, string>): Promise<Response> {
  const now = new Date().toISOString();
  const fail = (message: string, status = 400) => renderEditor(env, page, components, { error: message }, headers, status);
  const componentId = Number(form.get('component_id') || 0);

  if (action === 'componente-adicionar') {
    const type = String(form.get('tipo') || '');
    const kind = componentKind(type);
    if (!kind) return fail('Tipo de componente desconhecido.');
    const position = components.length ? Math.max(...components.map(c => c.position)) + 1 : 0;
    await env.CATALOG_DB.batch([
      env.CATALOG_DB.prepare('INSERT INTO special_components(page_id,type,position,config,created_at,updated_at) VALUES(?,?,?,?,?,?)').bind(page.id, type, position, kind.serialize(kind.blank()), now, now),
      env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=?').bind(now, page.id),
    ]);
    return redirect(`/especiais/${page.id}`);
  }

  const current = components.find(c => c.id === componentId);
  if (!current) return fail('Componente não encontrado.', 404);

  if (action === 'componente-remover') {
    await env.CATALOG_DB.batch([
      env.CATALOG_DB.prepare('DELETE FROM special_components WHERE id=? AND page_id=?').bind(current.id, page.id),
      env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=?').bind(now, page.id),
    ]);
    return redirect(`/especiais/${page.id}`);
  }
  if (action === 'componente-mover') {
    const ordered = moveById(components.map(c => ({ ...c, id: String(c.id) })), String(current.id), form.get('direcao') === '-1' ? -1 : 1);
    await env.CATALOG_DB.batch([
      ...ordered.map((c, index) => env.CATALOG_DB.prepare('UPDATE special_components SET position=?,updated_at=? WHERE id=? AND page_id=?').bind(index, now, Number(c.id), page.id)),
      env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=?').bind(now, page.id),
    ]);
    return redirect(`/especiais/${page.id}`);
  }

  const kind = componentKind(current.type);
  if (!kind) return fail(`Esta versão do Manager não sabe editar o componente "${current.type}".`);
  const values: Record<string, string> = {};
  for (const [key, value] of form.entries()) if (typeof value === 'string') values[key] = value;
  if (PRODUCT_ACTIONS[action]) {
    const resolved = await resolveProduct(env, values);
    if ('error' in resolved) return fail(resolved.error);
  }
  const result = kind.apply(kind.parse(current.config), action, values);
  if (!result) return fail('Ação desconhecida.');
  if ('error' in result) return fail(result.error);
  await env.CATALOG_DB.batch([
    env.CATALOG_DB.prepare('UPDATE special_components SET config=?,updated_at=? WHERE id=? AND page_id=?').bind(kind.serialize(result.config), now, current.id, page.id),
    env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=?').bind(now, page.id),
  ]);
  return redirect(`/especiais/${page.id}#c${current.id}`);
}

async function searchPublications(env: Env, url: URL): Promise<Response> {
  const query = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (query.length < 2) return json({ results: [] });
  const slug = parsePromotionSlug(query);
  const rows: OfferRow[] = [];
  if (slug) {
    const found = await env.CATALOG_DB.prepare(`${OFFER_SELECT} AND cl.slug=?`).bind(slug).first<OfferRow>();
    if (found) rows.push(found);
  }
  if (!/^https?:\/\//i.test(query) && !query.includes('/')) {
    const like = `%${query.replace(/[%_\\]/g, '')}%`;
    const byName = await env.CATALOG_DB.prepare(`${OFFER_SELECT} AND p.name LIKE ? ORDER BY cl.publish_on DESC LIMIT 12`).bind(like).all<OfferRow>();
    for (const row of byName.results) if (!rows.some(existing => existing.product_id === row.product_id)) rows.push(row);
  }
  const now = new Date();
  return json({
    results: rows.slice(0, 12).map(row => ({
      product_id: String(row.product_id), name: row.name, slug: row.slug, picture: row.picture,
      store: row.store_name, price: money(row.price), state: offerState(row, now), state_label: OFFER_STATE_LABEL[offerState(row, now)],
    })),
  });
}

/* --------------------------------------------------------------- roteador */

export async function specials(request: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url);
  const originOk = () => request.headers.get('Origin') === url.origin;
  try {
    if (url.pathname === '/especiais') {
      if (request.method === 'GET') return await listPage(env, url, headers);
      if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
      if (!originOk()) return new Response('Origem inválida', { status: 403, headers });
      if (String((await request.formData()).get('acao') || '') !== 'novo') return new Response('Dados inválidos', { status: 400, headers });
      return await createPage(env);
    }
    const match = url.pathname.match(/^\/especiais\/(\d+)(\/buscar)?$/);
    if (!match) return new Response('Não encontrado', { status: 404, headers });
    const id = Number(match[1]);
    if (match[2]) {
      if (request.method !== 'GET') return new Response('Método não permitido', { status: 405, headers });
      return await searchPublications(env, url);
    }
    const { page, components } = await loadPage(env, id);
    if (!page) return new Response('Página especial não encontrada', { status: 404, headers });
    if (request.method === 'GET') {
      const success = url.searchParams.has('salvo') ? 'Página salva.' : url.searchParams.has('publicado') ? 'Página publicada.' : url.searchParams.has('rascunho') ? 'A página voltou para rascunho e saiu do ar.' : undefined;
      return await renderEditor(env, page, components, { success }, headers);
    }
    if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
    if (!originOk()) return new Response('Origem inválida', { status: 403, headers });
    if (Number(request.headers.get('Content-Length')) > 1.5 * 1024 * 1024) return await renderEditor(env, page, components, { error: 'Os arquivos somam mais de 1,5 MB. Reduza as imagens.' }, headers, 413);
    const form = await request.formData();
    const action = String(form.get('acao') || '');
    const now = new Date().toISOString();

    if (action === 'salvar') return await savePage(env, page, components, form, headers);
    if (action === 'trocar-endereco') return await changeSlug(env, page, components, form, headers);
    if (action === 'publicar') {
      const problems = publishProblems({ title: page.title, slug: page.slug, description: page.description, items: components.flatMap(componentItems).length });
      if (problems.length) return await renderEditor(env, page, components, { problems }, headers, 400);
      await env.CATALOG_DB.prepare("UPDATE special_pages SET status='published',published_at=COALESCE(published_at,?),updated_at=? WHERE id=?").bind(now, now, page.id).run();
      return redirect(`/especiais/${page.id}?publicado=1`);
    }
    if (action === 'rascunho') {
      await env.CATALOG_DB.prepare("UPDATE special_pages SET status='draft',updated_at=? WHERE id=?").bind(now, page.id).run();
      return redirect(`/especiais/${page.id}?rascunho=1`);
    }
    if (action === 'componente-adicionar' || action === 'componente-mover' || action === 'componente-remover' || COMPONENT_ACTIONS[action]) {
      return await componentAction(env, page, components, action, form, headers);
    }
    return await renderEditor(env, page, components, { error: 'Ação desconhecida.' }, headers, 400);
  } catch (error) {
    // Antes do deploy que aplica a migração, as tabelas não existem: a tela explica em vez de dar erro 500.
    if (/no such table:?\s*special_/i.test(String((error as Error)?.message || error))) return new Response(wrap(MISSING_MIGRATION_HTML, 'Especiais'), { status: 503, headers });
    throw error;
  }
}
