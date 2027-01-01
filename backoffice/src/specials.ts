// Páginas especiais (/especiais/<slug> no site), geridas aqui no Manager.
// Dados no catálogo (CATALOG_DB): special_pages + special_components (migração 0008_special_pages.sql).
// Imagens no R2 CATEGORY_MEDIA, pasta "especiais/", servidas em /midia/especiais/<arquivo>.
// Com extensão nos imports: os testes rodam este arquivo direto no Node (strip-types), que não resolve import sem extensão.
import { adminify } from './admin.ts';
import { hasAlphaChannel, sniff, type Sniffed } from './category-media.ts';
import { fileSlug } from './store-media.ts';
import { publicationMatch } from './publication-search.ts';
import {
  dynamicCostWarning, parseDynamicOffers, serializeDynamicOffers, hasDynamicFilter, describeDynamicFilter, limitForLayout, searchDynamicOffers, resolveDynamicFilter, searchTaxonomy,
  DEFAULT_LIMIT_BY_LAYOUT, DEFAULT_DYNAMIC_LAYOUT, DYNAMIC_SORTS, DYNAMIC_TAGS_MODES, DYNAMIC_TITLE_MAX, DYNAMIC_SUBTITLE_MAX, DYNAMIC_TERM_MIN, DYNAMIC_TERM_MAX,
  MAX_DYNAMIC_TAGS, MAX_DYNAMIC_LIMIT, type DynamicOffersConfig, type DynamicSort, type DynamicTagsMode,
} from './dynamic-offers.ts';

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
/** Lado do quadrado da imagem do card da home; o envio pelo editor já chega reduzido a esse tamanho. */
export const CARD_SIZE = 480;
export const SPECIAL_LIMITS = {
  hero: { maxBytes: 500 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'], label: 'A imagem do topo' },
  og: { maxBytes: 300 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'], label: 'A imagem de compartilhamento' },
  card: { maxBytes: 40 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'], label: 'A imagem do card' },
  background: { maxBytes: 500 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'], label: 'A imagem de fundo' },
  hero_background: { maxBytes: 500 * 1024, types: ['image/jpeg', 'image/png', 'image/webp'], label: 'A imagem de fundo do cabeçalho' },
} as const;
export type SpecialImage = keyof typeof SPECIAL_LIMITS;
export const SPECIAL_IMAGES: SpecialImage[] = ['hero', 'og', 'card', 'background', 'hero_background'];
export const IMAGE_COLUMN: Record<SpecialImage, 'hero_image_url' | 'og_image' | 'card_image_url' | 'page_background_image_url' | 'hero_content_background_image_url'> = { hero: 'hero_image_url', og: 'og_image', card: 'card_image_url', background: 'page_background_image_url', hero_background: 'hero_content_background_image_url' };
export const PAGE_BACKGROUND_OPTIONS = { repeat: ['no-repeat', 'repeat'], x: ['left', 'center', 'right'], y: ['top', 'center', 'bottom'] } as const;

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
  if (kind === 'card' && (file.width !== CARD_SIZE || file.height !== CARD_SIZE)) {
    return { ok: false, error: `A imagem do card deve ter exatamente ${CARD_SIZE}×${CARD_SIZE} px (esta tem ${file.width}×${file.height}).` };
  }
  return { ok: true, file };
}

/* ------------------------------------------- home das páginas especiais */

// A home /especiais lista as páginas publicadas agrupadas por seção e abre com "Em alta agora".
// Estes campos (colunas da migração 0009) são tudo o que o site precisa para montar cada card.
export const LIST_SECTIONS = [
  { id: 'school', label: 'Colégios', hint: 'Lista de material de uma escola.' },
  { id: 'date', label: 'Datas e presentes', hint: 'Natal, Dia das Mães, Black Friday.' },
  { id: 'theme', label: 'Por tema', hint: 'Assuntos sem data marcada.' },
] as const;
export type ListSection = typeof LIST_SECTIONS[number]['id'];
export const DEFAULT_LIST_SECTION: ListSection = 'theme';
/** Seção vazia, antiga ou desconhecida cai em "Por tema": a página nunca some da home por causa disso. */
export const listSection = (value: unknown): ListSection =>
  LIST_SECTIONS.some(section => section.id === value) ? value as ListSection : DEFAULT_LIST_SECTION;
export const sectionLabel = (value: unknown): string => LIST_SECTIONS.find(section => section.id === listSection(value))!.label;

export const CARD_TITLE_MAX = 40, CARD_NOTE_MAX = 40;
export const LIST_RANK_MAX = 3;
export const LIST_RANK_LABEL: Record<number, string> = { 1: 'Destaque', 2: '2º lugar', 3: '3º lugar' };
/** 1, 2 ou 3 entram em "Em alta agora" (1 é o destaque). Vazio, zero ou fora da faixa ficam de fora. */
export function parseListRank(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value.trim()) : NaN;
  return Number.isInteger(number) && number >= 1 && number <= LIST_RANK_MAX ? number : null;
}
export type RankNeighbor = { id: number; title: string; card_title: string | null; list_rank: number | null };
/**
 * Outra página publicada que já ocupa esta posição de "Em alta agora". Serve só de aviso: duas
 * páginas na mesma posição não é erro — quem edita decide a ordem —, então nunca impede de salvar.
 */
export function rankConflict(rank: number | null, neighbors: RankNeighbor[]): RankNeighbor | null {
  if (rank == null) return null;
  return neighbors.find(neighbor => neighbor.list_rank === rank) ?? null;
}
/** Nome que vai no card: o nome curto quando existe, senão o título da página. */
export const cardName = (page: { card_title?: string | null; title?: string | null }): string =>
  String(page.card_title ?? '').trim() || String(page.title ?? '').trim();

/**
 * Foto ou ilustração: a imagem do card ou ocupa a lateral inteira do card na home (foto, que pode
 * ser cortada) ou fica solta no canto (ilustração com fundo transparente). O card não tem coluna
 * para isso e esta entrega não cria nenhuma, então o tipo vai no **nome do arquivo** — que já muda
 * a cada envio por causa do hash do conteúdo.
 */
export type CardImageKind = 'foto' | 'ilustracao';
const PHOTO_MARK = 'card-foto';
export const cardImageKind = (url: string | null | undefined): CardImageKind =>
  /-card-foto-[0-9a-f]+\.[a-z0-9]+$/i.test(String(url || '')) ? 'foto' : 'ilustracao';
/** Sem transparência não há como recortar a arte do fundo: é foto. */
export const detectCardImageKind = (bytes: Uint8Array): CardImageKind => (hasAlphaChannel(bytes) ? 'ilustracao' : 'foto');

/** Chave no R2: o hash do conteúdo entra no nome, então a URL muda quando a imagem muda e pode ser cacheada para sempre. */
export async function specialMediaKey(slug: string, kind: SpecialImage, bytes: Uint8Array, ext: string, cardKind?: CardImageKind): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hash = Array.from(digest.slice(0, 5), v => v.toString(16).padStart(2, '0')).join('');
  const name = kind === 'card' && cardKind === 'foto' ? PHOTO_MARK : kind;
  return `${SPECIAL_BUCKET_DIR}${fileSlug(slug)}-${name}-${hash}.${ext}`;
}

/** A mesma imagem com o outro tipo no nome: usado ao trocar foto↔ilustração sem reenviar o arquivo. */
export function cardKeyAs(url: string, next: CardImageKind): string | null {
  const key = specialKeyFromUrl(url);
  if (!key) return null;
  const renamed = next === 'foto' ? key.replace(/-card-([0-9a-f]+\.[a-z0-9]+)$/i, `-${PHOTO_MARK}-$1`) : key.replace(/-card-foto-([0-9a-f]+\.[a-z0-9]+)$/i, '-card-$1');
  return renamed === key ? null : renamed;
}
export const specialMediaUrl = (key: string) => SPECIAL_MEDIA_PREFIX + key.slice(SPECIAL_BUCKET_DIR.length);
export const specialKeyFromUrl = (url: string | null | undefined) =>
  url && url.startsWith(SPECIAL_MEDIA_PREFIX) ? SPECIAL_BUCKET_DIR + url.slice(SPECIAL_MEDIA_PREFIX.length) : null;

/* ------------------------------------------------------- config e ids */

export const NOTE_MAX = 500, GROUP_NAME_MAX = 80, ITEM_NAME_MAX = 120, ITEM_DESCRIPTION_MAX = 300;
/** Quantas vezes comprar a oferta (não quantas unidades a escola pede). Sem valor vale 1. */
export const QUANTITY_MIN = 1, QUANTITY_MAX = 99;
export type SpecialItem = { id: string; name: string; description: string; product_id: string | null; quantity: number };

/** Inteiro de 1 a 99. Ausente, fracionário, fora da faixa ou texto vira 1 — nunca derruba a leitura. */
export function parseQuantity(value: unknown): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  if (!Number.isInteger(number) || number < QUANTITY_MIN || number > QUANTITY_MAX) return 1;
  return number;
}
export type SpecialGroup = { id: string; name: string; items: SpecialItem[] };
export type ShoppingListConfig = { note: string; groups: SpecialGroup[] };

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
/** g = grupo, i = item da lista de compras, o = oferta de uma vitrine. */
export type IdPrefix = 'g' | 'i' | 'o';
/** Id curto e estável de grupo/item/oferta. Gerado uma vez: renomear, reordenar ou trocar a publicação nunca o muda. */
export function newId(prefix: IdPrefix, taken: Set<string> = new Set()): string {
  for (let attempt = 0; ; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(5));
    const id = prefix + '_' + Array.from(bytes, b => b.toString(36).padStart(2, '0')).join('').slice(0, 6);
    if (!taken.has(id)) { taken.add(id); return id; }
    if (attempt > 50) { const fallback = `${prefix}_${Date.now().toString(36)}${attempt}`; taken.add(fallback); return fallback; }
  }
}
const keepId = (value: unknown, prefix: IdPrefix, taken: Set<string>): string => {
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
      items.push({ id: keepId(item.id, 'i', taken), name, description: text(item.description, ITEM_DESCRIPTION_MAX), product_id: productId || null, quantity: parseQuantity(item.quantity) });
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
      // `quantity` só vai para o JSON quando vale a pena: 1 é o padrão de quem lê.
      items: g.items.map(i => ({ id: i.id, name: i.name, ...(i.description ? { description: i.description } : {}), ...(i.product_id ? { product_id: i.product_id } : {}), ...(i.quantity > 1 ? { quantity: i.quantity } : {}) })),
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
  publish_on?: string | null; store_name: string | null; offer_status: string | null; expired_at: string | null; last_checked_at: string | null;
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
      const item: SpecialItem = { id: newId('i', taken), name: itemName, description: text(values.description, ITEM_DESCRIPTION_MAX), product_id: productId || null, quantity: parseQuantity(values.quantity) };
      groups[groupIndex] = { ...groups[groupIndex], items: [...groups[groupIndex].items, item] };
      return { config: { ...config, groups } };
    }
    case 'item-salvar': {
      if (ownerIndex < 0) return { error: 'Item não encontrado.' };
      const itemName = name.slice(0, ITEM_NAME_MAX);
      if (!itemName) return { error: 'O nome curto do item é obrigatório.' };
      // Sem o campo (ex.: formulário antigo), a quantidade de hoje é mantida.
      const quantity = values.quantity === undefined ? null : parseQuantity(values.quantity);
      return { config: { ...config, groups: replaceItem(config.groups, ownerIndex, itemId, item => ({ ...item, name: itemName, description: text(values.description, ITEM_DESCRIPTION_MAX), quantity: quantity ?? item.quantity })) } };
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
    // Arrastar e soltar: leva o item para `group_id`, na posição `posicao`. Serve para trocar de
    // grupo e para reordenar dentro do mesmo grupo. O item vai inteiro, com o id de sempre — é ele
    // que guarda o "já tenho" de quem já usou a lista.
    case 'item-realocar': {
      if (ownerIndex < 0) return { error: 'Item não encontrado.' };
      if (groupIndex < 0) return { error: 'Grupo de destino não encontrado.' };
      const moved = config.groups[ownerIndex].items.find(item => item.id === itemId);
      if (!moved) return { error: 'Item não encontrado.' };
      const groups = config.groups.map(group => (group.items.some(item => item.id === itemId) ? { ...group, items: group.items.filter(item => item.id !== itemId) } : group));
      const target = groups[groupIndex];
      const asked = Number.parseInt(String(values.posicao ?? ''), 10);
      const at = Number.isInteger(asked) ? Math.min(Math.max(asked, 0), target.items.length) : target.items.length;
      const items = target.items.slice();
      items.splice(at, 0, moved);
      groups[groupIndex] = { ...target, items };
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
/** Adiciona ofertas na ordem selecionada, sem duplicar produtos já presentes no grupo. */
export function addOffersToGroup(config: ShoppingListConfig, groupId: string, offers: Pick<OfferRow, 'product_id' | 'name'>[]): { config: ShoppingListConfig; added: number; skipped: number } | { error: string } {
  const index = config.groups.findIndex(group => group.id === groupId);
  if (index < 0) return { error: 'Grupo não encontrado.' };
  const group = config.groups[index], existing = new Set(group.items.map(item => item.product_id).filter(Boolean));
  const taken = new Set(config.groups.flatMap(g => [g.id, ...g.items.map(i => i.id)]));
  const items = [...group.items]; let skipped = 0, added = 0;
  for (const offer of offers) {
    const productId = String(offer.product_id || ''), name = text(offer.name, ITEM_NAME_MAX);
    if (!productId || !name) return { error: 'Uma publicação não tem dados suficientes para ser adicionada.' };
    if (existing.has(productId)) { skipped++; continue; }
    existing.add(productId); items.push({ id: newId('i', taken), name, description: '', product_id: productId, quantity: 1 }); added++;
  }
  const groups = config.groups.slice(); groups[index] = { ...group, items };
  return { config: { ...config, groups }, added, skipped };
}

const replaceItem = (groups: SpecialGroup[], groupIndex: number, itemId: string, change: (item: SpecialItem) => SpecialItem): SpecialGroup[] => {
  const next = groups.slice();
  next[groupIndex] = { ...next[groupIndex], items: next[groupIndex].items.map(item => (item.id === itemId ? change(item) : item)) };
  return next;
};

/* -------------------------------------------------- ofertas selecionadas */

export const FEATURED_TITLE_MAX = 80, FEATURED_SUBTITLE_MAX = 160, FEATURED_OFFER_NAME_MAX = 120, FEATURED_NOTE_MAX = 80, FEATURED_OFFERS_MAX = 12;
/** Uma oferta escolhida à mão. `name` vazio = o site usa o nome do produto; `note` é o motivo da escolha. */
export type FeaturedOffer = { id: string; product_id: string; name: string; note: string };
export type FeaturedLayout = 'cards' | 'highlight' | 'grid' | 'ranking' | 'single' | 'band';
export type FeaturedOffersConfig = { title: string; subtitle: string; layout: FeaturedLayout; offers: FeaturedOffer[] };

/**
 * Diagramações da vitrine, na ordem do seletor. `ideal` é a faixa de ofertas em que o desenho
 * funciona: fora dela o editor avisa, mas nunca impede de salvar — quem edita manda.
 * Trocar a diagramação não mexe nas ofertas, na ordem nem nos motivos: é só a forma.
 */
export const FEATURED_LAYOUTS: { id: FeaturedLayout; label: string; when: string; ideal: [number, number] }[] = [
  { id: 'cards', label: 'Cards', when: 'Uso geral', ideal: [2, 6] },
  { id: 'highlight', label: 'Destaque', when: 'Uma principal e outras de apoio', ideal: [3, 4] },
  { id: 'grid', label: 'Grade', when: 'Muitas ofertas com foto grande', ideal: [4, 12] },
  { id: 'ranking', label: 'Ranking', when: 'Quando a ordem importa', ideal: [3, 10] },
  { id: 'single', label: 'Oferta única', when: 'Um achado', ideal: [1, 1] },
  { id: 'band', label: 'Faixa colorida', when: 'Fundo na cor da página', ideal: [3, 8] },
];
export const DEFAULT_FEATURED_LAYOUT: FeaturedLayout = 'cards';
export const featuredLayout = (value: unknown): FeaturedLayout =>
  FEATURED_LAYOUTS.some(l => l.id === value) ? value as FeaturedLayout : DEFAULT_FEATURED_LAYOUT;

/** Aviso de quantidade fora da faixa ideal da diagramação, ou '' quando está tudo certo. */
export function featuredLayoutWarning(layout: FeaturedLayout, count: number): string {
  const chosen = FEATURED_LAYOUTS.find(l => l.id === layout);
  if (!chosen || !count) return '';
  const [min, max] = chosen.ideal;
  if (layout === 'single' && count > 1) return `"Oferta única" mostra só a primeira oferta válida; as outras ${count - 1} ficam de fora no site.`;
  if (count < min) return `"${chosen.label}" fica melhor com ${min} a ${max} ofertas; esta vitrine tem ${count}.`;
  if (count > max) return `"${chosen.label}" fica melhor com ${min} a ${max} ofertas; esta vitrine tem ${count}.`;
  return '';
}

/** Mesma garantia de `parseShoppingList`: config quebrada nunca lança, vira vitrine vazia. */
export function parseFeaturedOffers(raw: unknown): FeaturedOffersConfig {
  const source = typeof raw === 'string' ? safeJson(raw) : raw;
  const obj = source && typeof source === 'object' && !Array.isArray(source) ? source as Record<string, unknown> : {};
  const taken = new Set<string>(), seen = new Set<string>(), offers: FeaturedOffer[] = [];
  for (const rawOffer of Array.isArray(obj.offers) ? obj.offers : []) {
    if (!rawOffer || typeof rawOffer !== 'object' || Array.isArray(rawOffer)) continue;
    if (offers.length >= FEATURED_OFFERS_MAX) break;
    const offer = rawOffer as Record<string, unknown>;
    const productId = typeof offer.product_id === 'string' ? offer.product_id.trim().slice(0, 120) : '';
    // Sem publicação não há o que mostrar; repetida, o site exibiria o mesmo produto duas vezes.
    if (!productId || seen.has(productId)) continue;
    seen.add(productId);
    offers.push({ id: keepId(offer.id, 'o', taken), product_id: productId, name: text(offer.name, FEATURED_OFFER_NAME_MAX), note: text(offer.note, FEATURED_NOTE_MAX) });
  }
  // Vitrine antiga (sem `layout`) e valor desconhecido caem em "cards": nada muda no que já está no ar.
  return { title: text(obj.title, FEATURED_TITLE_MAX), subtitle: text(obj.subtitle, FEATURED_SUBTITLE_MAX), layout: featuredLayout(obj.layout), offers };
}

export function serializeFeaturedOffers(config: FeaturedOffersConfig): string {
  return JSON.stringify({
    title: config.title,
    ...(config.subtitle ? { subtitle: config.subtitle } : {}),
    ...(config.layout && config.layout !== DEFAULT_FEATURED_LAYOUT ? { layout: config.layout } : {}),
    offers: config.offers.map(o => ({ id: o.id, product_id: o.product_id, ...(o.name ? { name: o.name } : {}), ...(o.note ? { note: o.note } : {}) })),
  });
}

const featuredItem = (offer: FeaturedOffer): SpecialItem => ({ id: offer.id, name: offer.name, description: '', product_id: offer.product_id, quantity: 1 });

/** Ações da vitrine. `values.product_id` já vem resolvido pelo servidor, como na lista de compras. */
export function applyFeaturedOffers(config: FeaturedOffersConfig, action: string, values: Record<string, string>): ApplyResult {
  const offerId = String(values.offer_id || '');
  const index = config.offers.findIndex(offer => offer.id === offerId);
  const direction: -1 | 1 = values.direcao === '-1' ? -1 : 1;

  switch (action) {
    case 'vitrine-salvar': {
      const title = text(values.title, FEATURED_TITLE_MAX);
      if (!title) return { error: 'Dê um título à vitrine (ex.: "Escolhas do nosso time").' };
      // Campo ausente no formulário mantém a diagramação atual; desconhecida vira "cards".
      const layout = values.layout === undefined ? config.layout : featuredLayout(values.layout);
      return { config: { ...config, title, subtitle: text(values.subtitle, FEATURED_SUBTITLE_MAX), layout } };
    }
    case 'vitrine-oferta-salvar': {
      if (index < 0) return { error: 'Oferta não encontrada.' };
      const offers = config.offers.slice();
      // Id e publicação preservados: só o texto muda.
      offers[index] = { ...offers[index], name: text(values.name, FEATURED_OFFER_NAME_MAX), note: text(values.note, FEATURED_NOTE_MAX) };
      return { config: { ...config, offers } };
    }
    case 'vitrine-oferta-mover':
      if (index < 0) return { error: 'Oferta não encontrada.' };
      return { config: { ...config, offers: moveById(config.offers, offerId, direction) } };
    // Arrastar e soltar: sem grupos, a vitrine só reordena.
    case 'vitrine-oferta-realocar': {
      if (index < 0) return { error: 'Oferta não encontrada.' };
      const offers = config.offers.filter(offer => offer.id !== offerId);
      const asked = Number.parseInt(String(values.posicao ?? ''), 10);
      const at = Number.isInteger(asked) ? Math.min(Math.max(asked, 0), offers.length) : offers.length;
      offers.splice(at, 0, config.offers[index]);
      return { config: { ...config, offers } };
    }
    case 'vitrine-oferta-remover':
      if (index < 0) return { error: 'Oferta não encontrada.' };
      return { config: { ...config, offers: config.offers.filter(offer => offer.id !== offerId) } };
    case 'vitrine-oferta-adicionar': {
      const productId = String(values.product_id || '').trim();
      if (!productId) return { error: 'Escolha uma publicação na busca ou informe o endereço /promocao/<slug>.' };
      if (config.offers.some(offer => offer.product_id === productId)) return { error: 'Esta publicação já está na vitrine.' };
      if (config.offers.length >= FEATURED_OFFERS_MAX) return { error: `A vitrine aceita no máximo ${FEATURED_OFFERS_MAX} ofertas.` };
      const taken = new Set(config.offers.map(offer => offer.id));
      const offer: FeaturedOffer = { id: newId('o', taken), product_id: productId, name: text(values.name, FEATURED_OFFER_NAME_MAX), note: text(values.note, FEATURED_NOTE_MAX) };
      return { config: { ...config, offers: [...config.offers, offer] } };
    }
    default:
      return null;
  }
}

/** Adiciona ofertas na ordem selecionada, sem repetir produto e sem passar do teto da vitrine. */
export function addOffersToFeatured(config: FeaturedOffersConfig, offers: Pick<OfferRow, 'product_id' | 'name'>[]): { config: FeaturedOffersConfig; added: number; skipped: number } | { error: string } {
  const existing = new Set(config.offers.map(offer => offer.product_id));
  const taken = new Set(config.offers.map(offer => offer.id));
  const next = [...config.offers]; let added = 0, skipped = 0;
  for (const offer of offers) {
    const productId = String(offer.product_id || '');
    if (!productId) return { error: 'Uma publicação não tem dados suficientes para ser adicionada.' };
    if (existing.has(productId)) { skipped++; continue; }
    if (next.length >= FEATURED_OFFERS_MAX) return { error: `A vitrine aceita no máximo ${FEATURED_OFFERS_MAX} ofertas; remova alguma antes de adicionar outras.` };
    existing.add(productId);
    next.push({ id: newId('o', taken), product_id: productId, name: '', note: '' });
    added++;
  }
  return { config: { ...config, offers: next }, added, skipped };
}

/* -------------------------------------------------- ofertas dinâmicas */

const FEATURED_LAYOUT_IDS = FEATURED_LAYOUTS.map(option => option.id);
export const parseDynamic = (raw: unknown) => parseDynamicOffers(raw, FEATURED_LAYOUT_IDS);

/**
 * Lê o filtro de um formulário do editor (ou de um pedido do MCP já normalizado). Devolve o erro
 * de texto em vez de lançar: quem chama decide se mostra na tela ou devolve ao assistente.
 * A existência das tags e da categoria é conferida à parte (`resolveDynamicFilter`), porque depende
 * do banco; aqui só o formato.
 */
export function readDynamicFields(config: DynamicOffersConfig, values: Record<string, string>): DynamicOffersConfig | { error: string } {
  const title = text(values.title, DYNAMIC_TITLE_MAX);
  if (!title) return { error: 'Dê um título ao componente (ex.: "Mais ofertas de volta às aulas").' };
  const term = text(values.term, DYNAMIC_TERM_MAX);
  if (term && term.length < DYNAMIC_TERM_MIN) return { error: `O termo deve ter de ${DYNAMIC_TERM_MIN} a ${DYNAMIC_TERM_MAX} caracteres.` };
  const tags: string[] = [];
  for (const raw of String(values.tags || '').split(/[,\s]+/)) {
    const tag = raw.trim().toLowerCase();
    if (!tag) continue;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag)) return { error: `"${tag}" não parece um slug de tag (use letras, números e hífens).` };
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > MAX_DYNAMIC_TAGS) return { error: `Escolha no máximo ${MAX_DYNAMIC_TAGS} tags.` };
  const category = text(values.category, 80).toLowerCase();
  if (category && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(category)) return { error: 'Categoria inválida.' };
  const layout = FEATURED_LAYOUT_IDS.includes(values.layout as FeaturedLayout) ? values.layout : config.layout;
  const next: DynamicOffersConfig = {
    title,
    subtitle: text(values.subtitle, DYNAMIC_SUBTITLE_MAX),
    layout,
    limit: limitForLayout(layout, values.limit === undefined || values.limit === '' ? config.limit : Number(values.limit)),
    sort: DYNAMIC_SORTS.some(option => option.id === values.sort) ? values.sort as DynamicSort : config.sort,
    filter: {
      term,
      tags,
      tags_mode: DYNAMIC_TAGS_MODES.some(option => option.id === values.tags_mode) ? values.tags_mode as DynamicTagsMode : 'any',
      category,
    },
  };
  if (!hasDynamicFilter(next.filter)) return { error: 'Informe ao menos um filtro: termo, tags ou categoria.' };
  return next;
}

export function applyDynamicOffers(config: DynamicOffersConfig, action: string, values: Record<string, string>): ApplyResult {
  if (action !== 'dinamica-salvar') return null;
  const next = readDynamicFields(config, values);
  return 'error' in next ? { error: next.error } : { config: next };
}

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
  featured_offers: {
    label: 'Ofertas selecionadas',
    hint: `Vitrine com título próprio: até ${FEATURED_OFFERS_MAX} ofertas escolhidas à mão, cada uma com o motivo da escolha.`,
    blank: () => ({ title: '', subtitle: '', layout: DEFAULT_FEATURED_LAYOUT, offers: [] } satisfies FeaturedOffersConfig),
    parse: raw => parseFeaturedOffers(raw),
    serialize: config => serializeFeaturedOffers(config as FeaturedOffersConfig),
    items: config => (config as FeaturedOffersConfig).offers.map(featuredItem),
    apply: (config, action, values) => applyFeaturedOffers(config as FeaturedOffersConfig, action, values),
    render: (config, ctx) => renderFeaturedOffers(config as FeaturedOffersConfig, ctx),
  },
  dynamic_offers: {
    label: 'Ofertas dinâmicas',
    hint: 'Ofertas que entram e saem sozinhas, por termo, tags ou categoria.',
    blank: () => ({ title: '', subtitle: '', layout: DEFAULT_DYNAMIC_LAYOUT, limit: DEFAULT_LIMIT_BY_LAYOUT[DEFAULT_DYNAMIC_LAYOUT], sort: 'recent', filter: { term: '', tags: [], tags_mode: 'any', category: '' } } satisfies DynamicOffersConfig),
    parse: raw => parseDynamic(raw),
    serialize: config => serializeDynamicOffers(config as DynamicOffersConfig),
    // Não tem itens próprios: o conteúdo é o resultado do filtro, lido a cada montagem da página.
    items: () => [],
    apply: (config, action, values) => applyDynamicOffers(config as DynamicOffersConfig, action, values),
    render: (config, ctx) => renderDynamicOffers(config as DynamicOffersConfig, ctx),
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
  // "Item" aqui é item de lista de compras ou oferta de vitrine: uma página só com vitrine também publica.
  if (!page.items) problems.push('Adicione ao menos 1 item ou oferta em algum componente.');
  return problems;
}

export type HomeCardInput = { listed: number; list_section: string | null; card_title: string | null; card_image_url: string | null };
/**
 * O que falta no card da home `/especiais`. É **aviso, não impedimento**: a página publica assim
 * mesmo — o site usa o título inteiro, joga a página em "Por tema" e desenha o card só com cor e
 * texto. Página fora da listagem (`listed = 0`) não tem card, então não avisa nada.
 */
export function homeCardWarning(page: HomeCardInput): string {
  if (!Number(page.listed)) return '';
  const missing: string[] = [];
  if (!String(page.card_title || '').trim()) missing.push('o nome curto');
  if (!LIST_SECTIONS.some(section => section.id === page.list_section)) missing.push('a seção');
  if (!String(page.card_image_url || '').trim()) missing.push('a imagem do card');
  if (!missing.length) return '';
  const list = missing.length > 1 ? `${missing.slice(0, -1).join(', ')} e ${missing.at(-1)}` : missing[0];
  return `A página aparece em /especiais sem ${list}. Dá para preencher depois, no bloco "Na página Especiais".`;
}

/* ------------------------------------------------------------------ dados */

export type PageRow = {
  id: number; slug: string; status: string; label: string | null; title: string; description: string | null; notice: string | null;
  hero_image_url: string | null; hero_image_alt: string | null; background_color: string | null; seo_title: string | null; seo_description: string | null;
  og_title: string | null; og_description: string | null; og_image: string | null; preview_token: string; published_at: string | null; created_at: string; updated_at: string;
  list_section: string | null; list_rank: number | null; card_title: string | null; card_note: string | null; card_image_url: string | null; listed: number;
  page_background_color: string | null; page_background_image_url: string | null; page_background_repeat: string | null; page_background_position_x: string | null; page_background_position_y: string | null;
  hero_content_background_color: string | null; hero_content_background_image_url: string | null; hero_content_background_style: string | null; hero_image_placement: string | null;
};
export type ComponentRow = { id: number; page_id: number; type: string; position: number; config: string };
export const PAGE_COLUMNS = 'id,slug,status,label,title,description,notice,hero_image_url,hero_image_alt,background_color,seo_title,seo_description,og_title,og_description,og_image,preview_token,published_at,created_at,updated_at,list_section,list_rank,card_title,card_note,card_image_url,listed,page_background_color,page_background_image_url,page_background_repeat,page_background_position_x,page_background_position_y,hero_content_background_color,hero_content_background_image_url,hero_content_background_style,hero_image_placement';
// Preço, nome e foto vêm de `products` (como em dispatch.ts e como o site mostra na página da oferta);
// de `publishings` saem só o estado e as datas da publicação atual apontada por catalog_latest.
const OFFER_SELECT = `SELECT cl.publish_on AS publish_on,cl.product_id AS product_id,cl.slug AS slug,p.name AS name,COALESCE(p.picture,'') AS picture,p.discounted_price AS price,COALESCE(p.full_price,0) AS full_price,s.name AS store_name,COALESCE(cl.offer_status,pb.offer_status) AS offer_status,pb.expired_at AS expired_at,COALESCE(pb.last_checked_at,cl.publish_on) AS last_checked_at FROM catalog_latest cl JOIN publishings pb ON pb.id=cl.publishing_id JOIN products p ON p.id=cl.product_id LEFT JOIN stores s ON s.id=cl.store_id WHERE p.deleted_at IS NULL`;

export async function loadOffers(env: Env, ids: string[]): Promise<Map<string, OfferRow>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const offers = new Map<string, OfferRow>();
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const rows = await env.CATALOG_DB.prepare(`${OFFER_SELECT} AND cl.product_id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all<OfferRow>();
    for (const row of rows.results) offers.set(String(row.product_id), row);
  }
  return offers;
}

export const componentItems = (row: ComponentRow): SpecialItem[] => {
  const kind = componentKind(row.type);
  return kind ? kind.items(kind.parse(row.config)) : [];
};

/**
 * O que a página tem para mostrar, na contagem que decide se dá para publicar. O componente
 * dinâmico não tem itens próprios — ele vale como um conteúdo só, desde que o filtro exista.
 */
export const pageItemCount = (rows: ComponentRow[]): number =>
  rows.reduce((total, row) => total + (row.type === 'dynamic_offers' ? (hasDynamicFilter(parseDynamic(row.config).filter) ? 1 : 0) : componentItems(row).length), 0);
const missingOffers = (items: SpecialItem[], offers: Map<string, OfferRow>, now: Date) =>
  items.filter(item => !item.product_id || !offers.has(item.product_id) || offerState(offers.get(item.product_id)!, now) === 'expired').length;

/* ------------------------------------------------------------------ telas */

// Visual do módulo. O shell do admin já traz .card, .stat e os botões roxos; aqui vem a camada de CMS:
// barra fixa de ações, colunas, painéis, cartões de página e as linhas de item.
const CSS = `
.sp-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.sp-i{width:15px;height:15px;flex:none;vertical-align:-2px}
/* --- botões: o padrão do admin é roxo cheio; aqui o padrão é discreto e só a ação principal é roxa --- */
/* classe dobrada: o seletor global do admin (button:not(.switch)) pinta todo botão de roxo e tem mais peso que uma classe só */
.sp-btn.sp-btn{border:1px solid var(--line);border-radius:9px;background:#fff;color:#4b4459;padding:9px 13px;font:650 13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:inline-flex;align-items:center;gap:7px;cursor:pointer;text-decoration:none;white-space:nowrap;transition:border-color .15s,background .15s,color .15s}
.sp-btn.sp-btn:hover{border-color:#c6b4e8;color:var(--ink);background:#fcfbfe}
.sp-btn.sp-btn.primary{background:#7131d8;border-color:#7131d8;color:#fff}
.sp-btn.sp-btn.primary:hover{background:#5f23c2;border-color:#5f23c2;color:#fff}
.sp-btn.sp-btn.danger{color:#b42318;border-color:#f0cbc8;background:#fff}
.sp-btn.sp-btn.danger:hover{background:#fef4f3;border-color:#e39e99;color:#8f1d13}
.sp-btn.sp-btn[disabled]{opacity:.45;cursor:default;background:#fff;border-color:var(--line);color:#8b8398}
.sp-btn.sp-btn.icon{padding:0;width:34px;height:34px;justify-content:center;color:#6f687a}
.sp-btn.sp-btn.sm{padding:7px 11px;font-size:12px}
.sp-btn.sp-btn.ghost{border-color:transparent;background:transparent;color:#6f31d7}
.sp-btn.sp-btn.ghost:hover{background:#f4eefd;border-color:transparent}
.sp-tools{display:flex;align-items:center;gap:6px}
.sp-tools form{display:inline-flex}
/* --- barra fixa de ações --- */
.sp-bar{position:sticky;top:12px;z-index:30;display:flex;align-items:center;gap:14px;justify-content:space-between;flex-wrap:wrap;background:#ffffffee;backdrop-filter:blur(10px);border:1px solid var(--line);border-radius:14px;padding:11px 14px;margin:0 0 20px;box-shadow:0 6px 20px #2411390d}
.sp-bar .who{display:flex;align-items:center;gap:11px;min-width:0}
.sp-bar .who strong{font-size:15px;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:46ch}
.sp-bar .who small{display:block;color:#857e91;font-size:11.5px}
.sp-dirty{display:none;align-items:center;gap:6px;font-size:12px;font-weight:650;color:#8a5a06}
.sp-dirty:before{content:"";width:7px;height:7px;border-radius:50%;background:#e8a317}
.sp-dirty.on{display:inline-flex}
/* --- pílulas de estado --- */
.sp-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:11.5px;font-weight:700;background:#f2f0f5;color:#6f687a;white-space:nowrap}
.sp-pill:before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.75}
.sp-pill.live{background:#e7f6ed;color:#13693a}
.sp-pill.draft{background:#f1edf8;color:#6b4ba0}
.sp-pill.warn{background:#fdf3e2;color:#8a5a06}
.sp-pill.danger{background:#fdecec;color:#b42318}
.sp-pill.flat:before{display:none}
/* --- listagem --- */
.sp-toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 16px}
.sp-toolbar input[type=search]{width:280px;padding:9px 12px;border-radius:9px}
.sp-chips{display:flex;gap:6px}
.sp-chip.sp-chip{border:1px solid var(--line);background:#fff;border-radius:999px;padding:7px 13px;font:650 12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#6f687a;cursor:pointer}
.sp-chip.sp-chip[aria-pressed=true]{background:#f1eafc;border-color:#d9c7f5;color:#5b25af}
.sp-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px}
.sp-page-card{display:flex;flex-direction:column;overflow:hidden;transition:border-color .15s,transform .15s,box-shadow .15s}
.sp-page-card:hover{border-color:#d4c3f1;box-shadow:0 10px 24px #24113912}
.sp-cover{display:block;height:112px;overflow:hidden;position:relative;background:linear-gradient(135deg,#f4eefd,#ece3fb)}
.sp-cover img{width:100%;height:112px;object-fit:cover;display:block}
.sp-cover span{position:absolute;inset:0;display:grid;place-items:center;font-size:30px;font-weight:800;color:#bda7ea}
.sp-page-card .body{display:flex;flex-direction:column;gap:9px;padding:14px 16px 16px;flex:1}
.sp-page-card h3{margin:0;font-size:15px;line-height:1.3}
.sp-slug{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;color:#6f687a;background:#f7f5fb;border:1px solid var(--line);border-radius:7px;padding:3px 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sp-meta{display:flex;gap:9px;flex-wrap:wrap;font-size:12px;color:#857e91;align-items:center}
.sp-card-actions{display:flex;gap:8px;margin-top:auto;padding-top:4px}
/* --- editor --- */
.sp-layout{display:grid;grid-template-columns:minmax(0,1fr) 332px;gap:18px;align-items:start}
@media(max-width:1120px){.sp-layout{grid-template-columns:1fr}}
.sp-side{display:flex;flex-direction:column;gap:14px;position:sticky;top:76px}
@media(max-width:1120px){.sp-side{position:static}}
.sp-panel{padding:16px 18px}
.sp-panel>h2,.sp-panel>h3{margin:0 0 4px;font-size:15px}
.sp-panel .hint{margin:0 0 14px;color:#857e91;font-size:12px;line-height:1.5}
details.sp-panel>summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;font-weight:700;font-size:15px}
details.sp-panel>summary::-webkit-details-marker{display:none}
details.sp-panel>summary:after{content:"⌄";color:#8b8398;transition:transform .2s}
details.sp-panel[open]>summary:after{transform:rotate(180deg)}
details.sp-panel[open]>summary{margin-bottom:14px}
.sp-field{display:block;margin:0 0 15px}
.sp-field>span{display:block;font-size:12px;font-weight:700;color:#5f576d;margin-bottom:6px}
.sp-field small,.sp-help{display:block;color:#857e91;font-size:11.5px;margin-top:6px;line-height:1.5}
.sp-field textarea{min-height:88px;resize:vertical}
.sp-two{display:grid;grid-template-columns:1fr 1fr;gap:0 16px}
@media(max-width:720px){.sp-two{grid-template-columns:1fr}}
.sp-kv{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-bottom:1px solid var(--line);font-size:12.5px}
.sp-kv:last-of-type{border-bottom:0}
.sp-kv span{color:#857e91}
.sp-kv strong{font-weight:700;text-align:right}
.sp-url{display:flex;gap:6px;align-items:center;margin:4px 0 2px}
.sp-url code{flex:1;font-size:11.5px;background:#f7f5fb;border:1px solid var(--line);border-radius:8px;padding:7px 9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#5f576d}
/* --- imagens --- */
.sp-media{display:flex;gap:14px;align-items:flex-start}
.sp-media .preview{width:112px;height:72px;border-radius:10px;border:1px solid var(--line);background:#faf9fd;object-fit:cover;flex:none}
.sp-media .drop{flex:1;min-width:0}
.sp-media input[type=file]{font-size:12px;padding:8px;background:#fcfbfe;border-style:dashed}
.sp-remove{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:#857e91;margin-top:8px}
.sp-remove input{width:auto}
/* --- bloco "Na página Especiais": liga/desliga e prévia do card, no desenho dos cards da listagem --- */
.sp-check{display:flex;align-items:center;gap:8px;margin:0 0 6px;font-size:13px;font-weight:700;color:#5f576d;cursor:pointer}
.sp-check input{width:auto;margin:0;accent-color:#7131d8}
/* Prévia do card da home: o mesmo desenho do site, nas duas diagramações. */
.sp-kinds{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:8px}
.sp-kind{display:flex;gap:8px;align-items:flex-start;border:1px solid var(--line);border-radius:11px;padding:10px;cursor:pointer;background:#fff}
.sp-kind:has(input:checked){border-color:#6f31d7;box-shadow:0 0 0 1px #6f31d7 inset}
.sp-kind input{width:auto;margin:2px 0 0;flex:none;accent-color:#6f31d7}
.sp-kind>span{min-width:0;flex:1}
.sp-kind strong{display:block;font-size:12.5px}
.sp-kind small{display:block;color:#857e91;font-size:11px;line-height:1.4;margin-top:2px}
.sp-card-preview{position:relative;display:flex;overflow:hidden;border-radius:18px;background:#f1eafc;max-width:260px;min-height:150px;margin-top:6px}
.sp-card-text{z-index:1;display:flex;flex-direction:column;width:100%;padding:14px}
.sp-card-preview[data-kind=foto] .sp-card-text{width:60%;padding-right:10px}
.sp-card-text h3{margin:0;font-size:15px;font-weight:800;line-height:1.2;color:#111827;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.sp-card-note{font-size:11.5px;line-height:1.35;color:#4b5563;margin-top:5px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sp-card-cta{margin-top:auto;padding-top:12px;font-size:11.5px;font-weight:700;color:#5b25af}
.sp-card-art{position:absolute;right:8px;bottom:8px;width:38%;height:60%;display:grid;place-items:center}
.sp-card-art img{width:100%;height:100%;object-fit:contain;object-position:bottom;border-radius:10px}
.sp-card-art span{font-size:26px;font-weight:800;color:#bda7ea}
.sp-card-preview[data-kind=foto] .sp-card-art{right:0;bottom:0;top:0;width:40%;height:auto}
.sp-card-preview[data-kind=foto] .sp-card-art img{object-fit:cover;object-position:center;border-radius:0}
/* --- componentes --- */
.sp-section-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:26px 0 12px}
.sp-section-head h2{margin:0;font-size:16px}
.sp-component{padding:0;overflow:hidden;margin-bottom:14px}
.sp-component>header{display:flex;align-items:center;gap:12px;padding:14px 16px;border-bottom:1px solid var(--line);background:#fcfbfe}
.sp-component>header .mark{width:34px;height:34px;border-radius:10px;background:#f1eafc;color:#6f31d7;display:grid;place-items:center;flex:none}
.sp-component>header h3{margin:0;font-size:14px}
.sp-component>header small{display:block;color:#857e91;font-size:11.5px}
.sp-component>.inner{padding:16px}
.sp-note{display:flex;gap:8px;align-items:flex-start;background:#faf9fd;border:1px solid var(--line);border-radius:11px;padding:12px}
.sp-note textarea{min-height:56px;font-size:13px}
/* --- grupos e itens --- */
.sp-group{border:1px solid var(--line);border-radius:12px;background:#fff;margin:12px 0;overflow:hidden}
.sp-group>summary{list-style:none;display:flex;align-items:center;gap:8px;padding:9px 11px;background:#faf9fd;cursor:pointer;flex-wrap:wrap}
.sp-group>summary::-webkit-details-marker{display:none}
.sp-group>summary .caret{color:#9a93a8;transition:transform .2s;flex:none}
.sp-group[open]>summary .caret{transform:rotate(90deg)}
.sp-ghost-input{border:1px solid transparent;background:transparent;font:700 14px inherit;padding:7px 9px;border-radius:8px}
.sp-ghost-input:hover{background:#fff;border-color:var(--line)}
.sp-ghost-input:focus{background:#fff;border-color:#b79ae6;outline:none}
/* só o formulário de renomear ocupa o espaço livre; os botões de mover/excluir ficam do tamanho deles */
.sp-group>summary>form{display:flex;align-items:center;gap:6px;flex:1;min-width:180px}
.sp-group>summary>.sp-tools{flex:none}
.sp-group>summary>.sp-tools form{flex:none}
.sp-items{list-style:none;margin:0;padding:0}
.sp-item{display:grid;grid-template-columns:56px minmax(0,1fr) auto;gap:12px;align-items:start;padding:12px;border-top:1px solid var(--line)}
/* Arrastar e soltar (só com JS; sem ele as setas continuam fazendo o trabalho). */
.sp-btn.sp-grip{display:none;cursor:grab;touch-action:none}
.sp-btn.sp-grip:active{cursor:grabbing}
.sp-dragging .sp-btn.sp-grip{display:inline-flex}
.sp-item.dragging{opacity:.45}
.sp-items.over{background:#faf7ff}
.sp-items .sp-drop-line{height:0;border-top:2px solid var(--brand,#7732E3);margin:0;list-style:none}
.sp-item:hover{background:#fdfcff}
.sp-item.alert{background:#fffafa}
.sp-item.alert:hover{background:#fff5f5}
.sp-thumb{width:56px;height:56px;border-radius:10px;border:1px solid var(--line);background:#faf9fd;display:grid;place-items:center;color:#c3b4e4;overflow:hidden}
.sp-thumb img{width:100%;height:100%;object-fit:contain}
.sp-item-main{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sp-item-main input[name=name]{flex:1 1 190px;min-width:0}
.sp-item-main input[name=description],.sp-item-main input[name=note]{flex:1 1 150px;min-width:0;font-weight:400;font-size:13px}
.sp-item-main input[name=quantity]{flex:0 0 68px;width:68px;text-align:center}
.sp-qty-total{display:inline-block;margin-left:8px;color:#4b4459;font-size:13px}
.sp-offer{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:#6f687a;margin:8px 0 0}
.sp-offer a{font-weight:600}
.sp-linkbox{margin-top:9px}
.sp-linkbox>summary{list-style:none;display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:650;color:#6f31d7;cursor:pointer;padding:3px 0}
.sp-linkbox>summary::-webkit-details-marker{display:none}
.sp-linkbox>div{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px}
.sp-search{position:relative;flex:1;min-width:220px;display:flex;gap:8px}
.sp-search input{flex:1}
.sp-results{position:absolute;top:calc(100% + 6px);left:0;right:auto;width:min(420px,72vw);z-index:40;background:#fff;border:1px solid var(--line);border-radius:12px;box-shadow:0 14px 34px #2411391f;padding:6px;max-height:330px;overflow:auto}
.sp-results button.sp-pick{display:flex;gap:10px;align-items:center;text-align:left;width:100%;padding:8px;border:0;background:transparent;color:var(--ink);font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;border-radius:9px;cursor:pointer;white-space:normal}
.sp-results button.sp-pick:hover{background:#f6f3fd;color:var(--ink)}
.sp-results img{width:38px;height:38px;object-fit:contain;border-radius:7px;border:1px solid var(--line);flex:none}
.sp-results small{color:#857e91}
.sp-results p{margin:0;padding:9px;font-size:12px;color:#857e91}
.sp-add{border-top:1px dashed #e0d9ec;background:#fcfbfe}
.sp-add>summary{list-style:none;display:flex;align-items:center;gap:7px;padding:11px 13px;font-size:12.5px;font-weight:650;color:#6f31d7;cursor:pointer}
.sp-add>summary::-webkit-details-marker{display:none}
.sp-add .fields{display:flex;gap:8px;flex-wrap:wrap;padding:0 13px 13px}
.sp-add .fields input{flex:1 1 180px}
/* --- seleção de publicações --- */
.sp-add-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:13px;background:#fcfbfe;border-top:1px dashed #e0d9ec}
.sp-add-actions small{color:#857e91;font-size:12px}
.sp-picker{border:0;border-radius:18px;padding:0;width:min(760px,calc(100vw - 32px));max-height:min(820px,calc(100vh - 32px));box-shadow:0 24px 80px #1f123855;overflow:hidden;color:var(--ink)}
.sp-picker::backdrop{background:#160c29a8;backdrop-filter:blur(3px)}
.sp-picker-shell{display:flex;flex-direction:column;max-height:min(820px,calc(100vh - 32px));background:#fff}
.sp-picker-head{display:flex;gap:16px;align-items:flex-start;justify-content:space-between;padding:22px 24px 16px}
.sp-picker-head h2{margin:0;font-size:21px;letter-spacing:-.3px}.sp-picker-head p{margin:5px 0 0;color:#756d80;font-size:13px}
.sp-picker-search{display:flex;gap:8px;padding:0 24px 14px}.sp-picker-search input{flex:1;min-width:0}
.sp-picker-body{overflow:auto;padding:0 24px 18px;min-height:180px}.sp-picker-state{font-size:13px;color:#766e82;padding:16px 0}
.sp-picker-results{display:grid;gap:8px}.sp-result{display:grid;grid-template-columns:22px 56px minmax(0,1fr);gap:12px;align-items:center;border:1px solid #ece6f2;border-radius:12px;padding:11px;cursor:pointer}
.sp-result:hover{border-color:#cdb6ee;background:#fcfaff}.sp-result:has(input:checked){border-color:#9a6ae5;background:#f7f1ff}.sp-result:has(input:disabled){opacity:.62;cursor:default}
.sp-result input{width:18px;height:18px;accent-color:#7131d8;margin:0}.sp-result img,.sp-result .placeholder{width:56px;height:56px;object-fit:contain;background:#faf9fd;border-radius:8px;border:1px solid #f0ebf4}
.sp-result strong{display:block;font-size:13px;line-height:1.35}.sp-result small{display:block;color:#7d7589;margin-top:5px;font-size:12px}
.sp-selected{display:flex;gap:6px;flex-wrap:wrap;padding:0 24px 12px;max-height:112px;overflow:auto}.sp-selected button.sp-chip{display:inline-flex;align-items:center;gap:6px;border:0;background:#f0e9fc;color:#5f28aa;padding:6px 10px;border-radius:99px;font-size:12px;cursor:pointer}.sp-selected button:hover{background:#e8dcfa}
.sp-picker-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:15px 24px;border-top:1px solid var(--line);background:#fcfbfe}.sp-picker-foot span{font-size:12px;color:#746c81}.sp-picker-foot .sp-tools{flex-wrap:wrap}
@media(max-width:600px){.sp-picker-head,.sp-picker-search,.sp-picker-foot{padding-left:16px;padding-right:16px}.sp-picker-body{padding-left:16px;padding-right:16px}.sp-selected{padding-left:16px;padding-right:16px}.sp-picker-foot{align-items:flex-start;flex-direction:column}}
/* --- seletor de diagramação da vitrine: miniatura, nome e quando usar (sp-diag; .sp-layout é a grade da página) --- */
.sp-diagrams{display:grid;grid-template-columns:repeat(auto-fit,minmax(148px,1fr));gap:8px;border:0;padding:0;margin:14px 0 0}
.sp-diagrams legend{font:600 12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#6f687a;padding:0;margin-bottom:6px}
.sp-diag{display:block;border:1px solid var(--line);border-radius:12px;padding:9px;background:#fff;cursor:pointer}
.sp-diag:hover{border-color:#c6b4e8;background:#fcfbfe}
.sp-diag:has(input:checked){border-color:#7131d8;background:#faf7ff;box-shadow:inset 0 0 0 1px #7131d8}
.sp-diag:has(input:focus-visible){outline:2px solid #7131d8;outline-offset:2px}
.sp-diag svg{display:block;width:100%;height:44px;border-radius:7px;background:#f4f2fa}
.sp-diag strong{display:block;margin-top:7px;font-size:13px;color:var(--ink)}
.sp-diag small{display:block;color:#857e91;font-size:11.5px;line-height:1.35}
/* --- componente dinâmico: filtro, etiquetas e prévia --- */
.sp-dyn{padding:16px 18px 18px}
.sp-dyn .sp-field{margin:0 0 12px}
.sp-filter{border:1px solid var(--line);border-radius:12px;padding:14px 14px 4px;margin:4px 0 14px;background:#fcfbfe}
.sp-filter legend{font:700 13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ink);padding:0 6px}
.sp-row{display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start}
.sp-modes{display:inline-flex;gap:12px;margin-left:4px;vertical-align:middle}
/* o admin desenha todo input como bloco de largura cheia; aqui o radio volta a ser um radio */
.sp-radio input[type=radio]{width:14px;height:14px;min-width:14px;display:inline-block;flex:none;margin:0;padding:0}
.sp-radio{display:inline-flex;align-items:center;gap:4px;cursor:pointer}
.sp-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px}
.sp-chips:empty{display:none}
.sp-chip{display:inline-flex;align-items:center;gap:6px;background:#f3eaff;color:#5b25af;border-radius:999px;padding:4px 6px 4px 11px;font:600 12px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
/* classe dobrada: o seletor global do admin pinta todo botão de roxo e tem mais peso que uma classe só */
.sp-chip .sp-x.sp-x{border:0;background:#0000;color:#5b25af;cursor:pointer;font:700 15px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;padding:0 2px;min-width:0}
.sp-chip .sp-x.sp-x:hover{color:#2b1a55}
.sp-preview{margin-top:14px;border:1px solid var(--line);border-radius:12px;padding:12px;background:#fff}
.sp-preview ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}
.sp-preview li{display:flex;gap:9px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:8px}
.sp-preview img{width:44px;height:44px;object-fit:contain;border-radius:7px;background:#f4f2fa;flex:none}
.sp-preview strong{display:block;font-size:12.5px;line-height:1.3;color:var(--ink)}
.sp-preview small{color:#857e91;font-size:11.5px}
/* --- avisos e vazios --- */
.sp-alert{border-radius:12px;padding:14px 16px;margin-bottom:16px;font-size:13px;border:1px solid}
.sp-alert.error{background:#fef4f3;border-color:#f0cbc8;color:#8f1d13}
.sp-alert.warn{background:#fdf8ec;border-color:#f0ddb4;color:#7a5405}
.sp-alert.ok{background:#eefaf2;border-color:#c3e9d2;color:#13693a}
.sp-alert strong{display:block;margin-bottom:4px}
.sp-alert ul{margin:6px 0 0 18px;padding:0}
.sp-alert .sp-tools{margin-top:12px}
.sp-empty{border:1px dashed #d9d2e6;border-radius:14px;padding:40px 28px;text-align:center;color:#7d7589;background:#fcfbfe}
.sp-empty strong{display:block;font-size:15px;color:var(--ink);margin-bottom:6px}
.sp-empty p{margin:0 auto 16px;max-width:46ch;font-size:13px}
`;

const wrap = (content: string, title: string) => adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | DescontoBom Manager</title><style>${CSS}</style></head><body><header></header><main>${content}<script src="/especiais.js" defer></script></main></body></html>`, 'specials');
const redirect = (location: string) => new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
const money = (value: number | null) => (value == null || Number.isNaN(Number(value)) ? '' : Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const when = (iso: string | null) => { const date = iso ? new Date(String(iso).replace(' ', 'T')) : null; return date && !Number.isNaN(date.getTime()) ? date.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—'; };
const mediaSrc = (url: string | null) => (url ? (url.startsWith('/') ? SITE + url : url) : '');
const previewLink = (slug: string, token: string) => `${SITE}/especiais/${encodeURIComponent(slug)}?previa=${encodeURIComponent(token)}`;
const previewUrl = (page: PageRow) => previewLink(page.slug, page.preview_token);
/**
 * "Ver no site" com a marca da última gravação. A borda do site guarda o HTML das páginas especiais
 * por 5 minutos, então, logo depois de salvar, o endereço limpo ainda devolve a versão anterior — o
 * que já pareceu "o título não aparece". O `v` muda a cada gravação e some do endereço que se copia.
 */
const freshUrl = (page: { slug: string; updated_at: string }) =>
  `${SITE}/especiais/${encodeURIComponent(page.slug)}?v=${Date.parse(page.updated_at) || Date.now()}`;
const MISSING_MIGRATION_HTML = '<div class="page-heading"><div><div class="page-kicker">Site</div><h1>Especiais</h1></div></div><div class="sp-alert error"><strong>Falta aplicar a migração das páginas especiais.</strong>A migração <code>0008_special_pages.sql</code> roda no próximo deploy do Manager. Para aplicar agora: <code>npx wrangler d1 migrations apply descontobom-catalogo-mongo-2025 --remote</code> na pasta do backoffice.</div>';

/** Ícones de 16px (stroke currentColor), para os botões não dependerem de glifos de texto. */
const svg = (path: string) => `<svg class="sp-i" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const ICON = {
  up: svg('<path d="M8 13V3M3.5 7.5 8 3l4.5 4.5"/>'),
  down: svg('<path d="M8 3v10M3.5 8.5 8 13l4.5-4.5"/>'),
  trash: svg('<path d="M2.8 4.2h10.4M6.4 4.2V2.9h3.2v1.3M4.3 4.2l.6 8.2a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.6-8.2"/>'),
  plus: svg('<path d="M8 3.2v9.6M3.2 8h9.6"/>'),
  check: svg('<path d="M3 8.5 6.4 12 13 4.6"/>'),
  link: svg('<path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 1 0-3.7-3.7l-.8.8"/><path d="M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 1 0 3.7 3.7l.8-.8"/>'),
  external: svg('<path d="M9 2.8h4.2V7M13.2 2.8 7.4 8.6M12 9.6v2.8a1 1 0 0 1-1 1H3.6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.8"/>'),
  copy: svg('<rect x="5.6" y="5.6" width="7.6" height="7.6" rx="1.6"/><path d="M10.4 5.6V4.4a1.6 1.6 0 0 0-1.6-1.6H4.4a1.6 1.6 0 0 0-1.6 1.6v4.4a1.6 1.6 0 0 0 1.6 1.6h1.2"/>'),
  list: svg('<path d="M6 4.4h7.2M6 8h7.2M6 11.6h7.2M2.9 4.4h.01M2.9 8h.01M2.9 11.6h.01"/>'),
  image: svg('<rect x="2.6" y="3.4" width="10.8" height="9.2" rx="1.6"/><path d="m3.4 11 2.8-2.8 2 2 2.2-2.4 2.2 2.4"/><circle cx="6" cy="6.2" r=".9"/>'),
  eye: svg('<path d="M1.6 8s2.4-4.2 6.4-4.2S14.4 8 14.4 8s-2.4 4.2-6.4 4.2S1.6 8 1.6 8Z"/><circle cx="8" cy="8" r="1.8"/>'),
  search: svg('<circle cx="7.2" cy="7.2" r="4.1"/><path d="m10.3 10.3 2.6 2.6"/>'),
  grip: svg('<path d="M6.2 3.4h.01M6.2 8h.01M6.2 12.6h.01M9.8 3.4h.01M9.8 8h.01M9.8 12.6h.01" stroke-width="2.2"/>'),
};
const iconButton = (icon: string, label: string, extra = '') =>
  `<button class="sp-btn icon" title="${esc(label)}" aria-label="${esc(label)}"${extra}>${icon}</button>`;

/** "há 3 min", "há 2 h", "ontem" — a data exata fica no title. */
function since(iso: string | null): string {
  const date = iso ? new Date(String(iso).replace(' ', 'T')) : null;
  if (!date || Number.isNaN(date.getTime())) return '—';
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'ontem';
  if (days < 30) return `há ${days} dias`;
  return when(iso).split(',')[0];
}

/** "2 × R$ 6,50 = R$ 13,00" quando o item pede mais de uma compra da mesma oferta. Em centavos, para a conta fechar. */
function quantityTotal(item: SpecialItem, offers: Map<string, OfferRow>): string {
  if (item.quantity < 2) return '';
  const price = item.product_id ? offers.get(item.product_id)?.price ?? null : null;
  if (price == null) return ` <span class="sp-qty-total">Comprar ${item.quantity}×</span>`;
  const cents = Math.round(price * 100) * item.quantity;
  return ` <span class="sp-qty-total">${item.quantity} × ${esc(money(price))} = <strong>${esc(money(cents / 100))}</strong></span>`;
}

type OfferSummary = { pill: string; detail: string; alert: boolean; picture: string | null; linked: boolean };
function offerSummary(item: SpecialItem, offers: Map<string, OfferRow>, now: Date): OfferSummary {
  if (!item.product_id) {
    return { pill: '<span class="sp-pill">Sem publicação</span>', detail: 'O item aparece no site sem preço e sem botão de oferta.', alert: false, picture: null, linked: false };
  }
  const offer = offers.get(item.product_id);
  if (!offer) {
    return {
      pill: '<span class="sp-pill danger">Publicação removida</span>',
      detail: `Nada no catálogo para <code>${esc(item.product_id)}</code>. Vincule outra publicação.`,
      alert: true, picture: null, linked: true,
    };
  }
  const state = offerState(offer, now);
  const detail = `<a href="${SITE}/promocao/${encodeURIComponent(offer.slug)}" target="_blank" rel="noopener">${esc(offer.name)}</a>${offer.store_name ? ` · ${esc(offer.store_name)}` : ''}${offer.price != null ? ` · <strong>${esc(money(offer.price))}</strong>` : ''}`;
  return {
    pill: `<span class="sp-pill ${state === 'active' ? 'live' : state === 'stale' ? 'warn' : 'danger'}">${OFFER_STATE_LABEL[state]}</span>`,
    detail, alert: state === 'expired', picture: offer.picture, linked: true,
  };
}

// Campo de busca de publicação (o JS transforma em lista de resultados; sem JS, aceita /promocao/<slug>).
const searchField = (label: string, placeholder: string) =>
  `<span class="sp-search"><input type="text" name="promocao" placeholder="${esc(placeholder)}" aria-label="${esc(label)}" data-search-input autocomplete="off">
<button type="button" class="sp-btn icon" data-search-go title="Buscar publicação" aria-label="Buscar publicação" hidden>${ICON.search}</button>
<div class="sp-results" data-search-results hidden></div></span>`;

function renderShoppingList(config: ShoppingListConfig, ctx: RenderContext): string {
  const hidden = `<input type="hidden" name="component_id" value="${ctx.componentId}">`;
  const groups = config.groups.map((group, index) => {
    const items = group.items.map((item, itemIndex) => {
      const summary = offerSummary(item, ctx.offers, ctx.now);
      const itemFields = `${hidden}<input type="hidden" name="item_id" value="${esc(item.id)}">`;
      return `<li class="sp-item${summary.alert ? ' alert' : ''}" data-item="${esc(item.id)}" data-group="${esc(group.id)}">
<span class="sp-thumb">${summary.picture ? `<img src="${esc(summary.picture)}" alt="" loading="lazy">` : ICON.image}</span>
<div>
<form method="post" class="sp-item-main" data-dirty-form>${itemFields}<input type="hidden" name="acao" value="item-salvar">
<input type="text" name="name" value="${esc(item.name)}" maxlength="${ITEM_NAME_MAX}" required aria-label="Nome curto do item" placeholder="Nome curto do item">
<input type="text" name="description" value="${esc(item.description)}" maxlength="${ITEM_DESCRIPTION_MAX}" placeholder="Descrição (opcional)" aria-label="Descrição do item">
<input type="number" name="quantity" value="${item.quantity}" min="${QUANTITY_MIN}" max="${QUANTITY_MAX}" step="1" inputmode="numeric" title="Quantas vezes comprar esta oferta" aria-label="Quantidade do item">
<button class="sp-btn sm" data-dirty-save>${ICON.check} Salvar</button></form>
<p class="sp-offer">${summary.pill} ${summary.detail}${quantityTotal(item, ctx.offers)}</p>
<details class="sp-linkbox" data-search="${ctx.pageId}"><summary>${ICON.link} ${summary.linked ? 'Trocar publicação' : 'Vincular publicação'}</summary><div>
<form method="post" class="sp-linkform">${itemFields}<input type="hidden" name="acao" value="item-vincular"><input type="hidden" name="product_id" value="" data-search-id>
${searchField('Publicação do item', 'Buscar por nome ou colar /promocao/<slug>')}
<button class="sp-btn sm primary">${summary.linked ? 'Trocar' : 'Vincular'}</button></form>
${item.product_id ? `<form method="post">${itemFields}<input type="hidden" name="acao" value="item-desvincular"><button class="sp-btn sm">Desvincular</button></form>` : ''}
</div></details>
</div>
<div class="sp-tools">
<button type="button" class="sp-btn icon sp-grip" data-drag-handle title="Arrastar para outro grupo" aria-label="Arrastar “${esc(item.name)}” para outro grupo">${ICON.grip}</button>
<form method="post">${itemFields}<input type="hidden" name="acao" value="item-mover"><input type="hidden" name="direcao" value="-1">${iconButton(ICON.up, 'Subir item', itemIndex === 0 ? ' disabled' : '')}</form>
<form method="post">${itemFields}<input type="hidden" name="acao" value="item-mover"><input type="hidden" name="direcao" value="1">${iconButton(ICON.down, 'Descer item', itemIndex === group.items.length - 1 ? ' disabled' : '')}</form>
<form method="post" data-confirm="Remover o item “${esc(item.name)}”?">${itemFields}<input type="hidden" name="acao" value="item-remover"><button class="sp-btn icon danger" title="Excluir item" aria-label="Excluir item">${ICON.trash}</button></form>
</div></li>`;
    }).join('');

    const missing = group.items.filter(item => offerSummary(item, ctx.offers, ctx.now).alert || !item.product_id).length;
    return `<details class="sp-group" open>
<summary><span class="caret">›</span>
<form method="post" data-dirty-form>${hidden}<input type="hidden" name="acao" value="grupo-renomear"><input type="hidden" name="group_id" value="${esc(group.id)}">
<input type="text" name="name" value="${esc(group.name)}" maxlength="${GROUP_NAME_MAX}" required aria-label="Nome do grupo" class="sp-ghost-input">
<button class="sp-btn sm" data-dirty-save>${ICON.check} Renomear</button></form>
<span class="sp-pill flat">${group.items.length} ${group.items.length === 1 ? 'item' : 'itens'}</span>
${missing ? `<span class="sp-pill warn">${missing} sem oferta</span>` : ''}
<span class="sp-tools">
<form method="post">${hidden}<input type="hidden" name="acao" value="grupo-mover"><input type="hidden" name="group_id" value="${esc(group.id)}"><input type="hidden" name="direcao" value="-1">${iconButton(ICON.up, 'Subir grupo', index === 0 ? ' disabled' : '')}</form>
<form method="post">${hidden}<input type="hidden" name="acao" value="grupo-mover"><input type="hidden" name="group_id" value="${esc(group.id)}"><input type="hidden" name="direcao" value="1">${iconButton(ICON.down, 'Descer grupo', index === config.groups.length - 1 ? ' disabled' : '')}</form>
<form method="post" data-confirm="Excluir o grupo “${esc(group.name)}” e seus ${group.items.length} item(ns)?">${hidden}<input type="hidden" name="acao" value="grupo-remover"><input type="hidden" name="group_id" value="${esc(group.id)}"><button class="sp-btn icon danger" title="Excluir grupo" aria-label="Excluir grupo">${ICON.trash}</button></form>
</span></summary>
<ul class="sp-items" data-drop-group="${esc(group.id)}">${items || '<li class="sp-item" data-empty style="grid-template-columns:1fr;color:#857e91;font-size:13px">Nenhum item neste grupo ainda. Arraste um item de outro grupo para cá.</li>'}</ul>
<div class="sp-add-actions" data-picker-actions hidden><button type="button" class="sp-btn primary" data-open-picker data-page="${ctx.pageId}" data-component="${ctx.componentId}" data-group="${esc(group.id)}" data-group-name="${esc(group.name)}" data-existing="${esc(JSON.stringify(group.items.map(item => item.product_id).filter(Boolean)))}">${ICON.search} Buscar e adicionar publicações</button><small>Selecione uma ou várias ofertas.</small></div>
<details class="sp-add" data-search="${ctx.pageId}"><summary>${ICON.plus} Adicionar item manualmente</summary>
<form method="post" class="fields">${hidden}<input type="hidden" name="acao" value="item-adicionar"><input type="hidden" name="group_id" value="${esc(group.id)}"><input type="hidden" name="product_id" value="" data-search-id>
<input type="text" name="name" maxlength="${ITEM_NAME_MAX}" placeholder="Nome curto do item" aria-label="Nome curto do novo item" data-search-name>
<input type="text" name="description" maxlength="${ITEM_DESCRIPTION_MAX}" placeholder="Descrição (opcional)" aria-label="Descrição do novo item">
<label class="sp-field" style="flex:0 0 110px;margin:0"><span>Quantidade</span><input type="number" name="quantity" value="1" min="${QUANTITY_MIN}" max="${QUANTITY_MAX}" step="1" inputmode="numeric" aria-label="Quantidade do novo item"></label>
${searchField('Publicação do novo item', 'Publicação (opcional): nome ou /promocao/<slug>')}
<button class="sp-btn primary">${ICON.plus} Adicionar</button></form></details>
</details>`;
  }).join('');

  // Formulário único do arrastar e soltar: o JS preenche o destino e envia. Sem JS ele nunca é usado.
  const dropForm = `<form method="post" hidden data-drop-form>${hidden}<input type="hidden" name="acao" value="item-realocar">
<input type="hidden" name="item_id" value=""><input type="hidden" name="group_id" value=""><input type="hidden" name="posicao" value=""></form>`;

  return `${dropForm}<form method="post" class="sp-note" data-dirty-form>${hidden}<input type="hidden" name="acao" value="nota">
<label class="sp-field" style="flex:1;margin:0"><span>De onde vem esta lista</span>
<textarea name="note" maxlength="${NOTE_MAX}" placeholder="Ex.: Lista de 2027 do 4º ano, conferida em 20/12. Vazio = a seção some no site.">${esc(config.note)}</textarea></label>
<button class="sp-btn sm" data-dirty-save style="margin-top:26px">${ICON.check} Salvar</button></form>
${groups || '<div class="sp-empty" style="margin-top:14px"><strong>Nenhum grupo ainda</strong><p>Os itens da lista ficam dentro de grupos, como “Cadernos e papéis” ou “Escrita”.</p></div>'}
<form method="post" class="sp-tools" style="margin-top:14px">${hidden}<input type="hidden" name="acao" value="grupo-adicionar">
<input type="text" name="name" maxlength="${GROUP_NAME_MAX}" placeholder="Nome do novo grupo" required aria-label="Nome do novo grupo" style="max-width:280px">
<button class="sp-btn primary">${ICON.plus} Criar grupo</button></form>`;
}

/** Miniaturas do seletor: o desenho de cada diagramação em blocos, sem texto nenhum. */
const LAYOUT_THUMB: Record<FeaturedLayout, string> = {
  cards: '<rect x="6" y="8" width="26" height="28" rx="4"/><rect x="37" y="8" width="26" height="28" rx="4"/><rect x="68" y="8" width="26" height="28" rx="4"/>',
  highlight: '<rect x="6" y="8" width="40" height="28" rx="4"/><rect x="51" y="8" width="43" height="7" rx="3"/><rect x="51" y="18" width="43" height="7" rx="3"/><rect x="51" y="29" width="43" height="7" rx="3"/>',
  grid: '<rect x="6" y="8" width="20" height="12" rx="3"/><rect x="30" y="8" width="20" height="12" rx="3"/><rect x="54" y="8" width="20" height="12" rx="3"/><rect x="78" y="8" width="16" height="12" rx="3"/><rect x="6" y="24" width="20" height="12" rx="3"/><rect x="30" y="24" width="20" height="12" rx="3"/><rect x="54" y="24" width="20" height="12" rx="3"/><rect x="78" y="24" width="16" height="12" rx="3"/>',
  ranking: '<rect x="6" y="7" width="6" height="9" rx="2"/><rect x="16" y="7" width="78" height="9" rx="3"/><rect x="6" y="19" width="6" height="9" rx="2"/><rect x="16" y="19" width="78" height="9" rx="3"/><rect x="6" y="31" width="6" height="7" rx="2"/><rect x="16" y="31" width="78" height="7" rx="3"/>',
  single: '<rect x="6" y="8" width="40" height="28" rx="4"/><rect x="51" y="12" width="43" height="7" rx="3"/><rect x="51" y="23" width="28" height="7" rx="3"/>',
  band: '<rect x="2" y="4" width="96" height="36" rx="6" fill="#7131d8"/><rect x="8" y="12" width="22" height="6" rx="3" fill="#ffffff"/><rect x="8" y="22" width="16" height="5" rx="2.5" fill="#d9c8f7"/><rect x="36" y="10" width="18" height="24" rx="3" fill="#ffffff"/><rect x="58" y="10" width="18" height="24" rx="3" fill="#ffffff"/><rect x="80" y="10" width="14" height="24" rx="3" fill="#ffffff"/>',
};

/**
 * Seletor de diagramação: seis opções em radio, com miniatura, nome e quando usar.
 * `count` é quantas ofertas a vitrine tem (ou vai pedir, no componente dinâmico): é o que decide o
 * aviso de quantidade. `suggest` liga a sugestão de quantidade ao trocar de diagramação.
 */
function layoutPicker(layout: string, count: number, suggest = false): string {
  const warning = featuredLayoutWarning(layout as FeaturedLayout, count);
  const options = FEATURED_LAYOUTS.map(option => {
    const [min, max] = option.ideal;
    const range = min === max ? `${min} oferta` : `${min} a ${max} ofertas`;
    const on = option.id === layout;
    return `<label class="sp-diag"><input type="radio" class="sp-sr" name="layout" value="${option.id}"${on ? ' checked' : ''}${suggest ? ` data-suggest-limit="${DEFAULT_LIMIT_BY_LAYOUT[option.id] ?? 8}"` : ''}>
<svg viewBox="0 0 100 44" aria-hidden="true" fill="#c9bbe8">${LAYOUT_THUMB[option.id]}</svg>
<strong>${esc(option.label)}</strong><small>${esc(option.when)} · ${range}</small></label>`;
  }).join('');
  return `<fieldset class="sp-diagrams"><legend>Diagramação</legend>${options}</fieldset>
${warning ? `<p class="sp-alert warn" style="margin:10px 0 0">${esc(warning)}</p>` : ''}`;
}

function renderFeaturedOffers(config: FeaturedOffersConfig, ctx: RenderContext): string {
  const hidden = `<input type="hidden" name="component_id" value="${ctx.componentId}">`;
  // Um contêiner de drop por componente: o JS usa esse nome para saber que a oferta não mudou de lugar.
  const dropGroup = `v${ctx.componentId}`;
  const full = config.offers.length >= FEATURED_OFFERS_MAX;

  const offers = config.offers.map((offer, index) => {
    const summary = offerSummary(featuredItem(offer), ctx.offers, ctx.now);
    const fields = `${hidden}<input type="hidden" name="offer_id" value="${esc(offer.id)}">`;
    const label = offer.name || ctx.offers.get(offer.product_id)?.name || 'esta oferta';
    return `<li class="sp-item${summary.alert ? ' alert' : ''}" data-item="${esc(offer.id)}" data-group="${dropGroup}">
<span class="sp-thumb">${summary.picture ? `<img src="${esc(summary.picture)}" alt="" loading="lazy">` : ICON.image}</span>
<div>
<form method="post" class="sp-item-main" data-dirty-form>${fields}<input type="hidden" name="acao" value="vitrine-oferta-salvar">
<input type="text" name="name" value="${esc(offer.name)}" maxlength="${FEATURED_OFFER_NAME_MAX}" placeholder="Nome curto (vazio usa o nome do produto)" aria-label="Nome curto da oferta">
<input type="text" name="note" value="${esc(offer.note)}" maxlength="${FEATURED_NOTE_MAX}" placeholder="Motivo da escolha (opcional)" aria-label="Motivo da escolha">
<button class="sp-btn sm" data-dirty-save>${ICON.check} Salvar</button></form>
<p class="sp-offer">${summary.pill} ${summary.detail}</p>
</div>
<div class="sp-tools">
<button type="button" class="sp-btn icon sp-grip" data-drag-handle title="Arrastar para reordenar" aria-label="Arrastar “${esc(label)}” para reordenar">${ICON.grip}</button>
<form method="post">${fields}<input type="hidden" name="acao" value="vitrine-oferta-mover"><input type="hidden" name="direcao" value="-1">${iconButton(ICON.up, 'Subir oferta', index === 0 ? ' disabled' : '')}</form>
<form method="post">${fields}<input type="hidden" name="acao" value="vitrine-oferta-mover"><input type="hidden" name="direcao" value="1">${iconButton(ICON.down, 'Descer oferta', index === config.offers.length - 1 ? ' disabled' : '')}</form>
<form method="post" data-confirm="Remover “${esc(label)}” da vitrine?">${fields}<input type="hidden" name="acao" value="vitrine-oferta-remover"><button class="sp-btn icon danger" title="Excluir oferta" aria-label="Excluir oferta">${ICON.trash}</button></form>
</div></li>`;
  }).join('');

  // Formulário único do arrastar e soltar: o JS preenche a posição e envia. Sem JS, as setas fazem o trabalho.
  const dropForm = `<form method="post" hidden data-drop-form>${hidden}<input type="hidden" name="acao" value="vitrine-oferta-realocar">
<input type="hidden" name="offer_id" value=""><input type="hidden" name="posicao" value=""></form>`;

  return `${dropForm}<form method="post" class="sp-note" data-dirty-form>${hidden}<input type="hidden" name="acao" value="vitrine-salvar">
<div style="flex:1;min-width:0">
<label class="sp-field" style="margin:0 0 12px"><span>Título da vitrine</span>
<input type="text" name="title" value="${esc(config.title)}" maxlength="${FEATURED_TITLE_MAX}" required placeholder="Escolhas do nosso time" aria-label="Título da vitrine"></label>
<label class="sp-field" style="margin:0"><span>Subtítulo</span>
<input type="text" name="subtitle" value="${esc(config.subtitle)}" maxlength="${FEATURED_SUBTITLE_MAX}" placeholder="Produtos que separamos à mão para esta lista" aria-label="Subtítulo da vitrine">
<small>Opcional. Vazio = o site mostra só o título.</small></label>
${layoutPicker(config.layout, config.offers.length)}
</div>
<button class="sp-btn sm" data-dirty-save style="margin-top:26px">${ICON.check} Salvar</button></form>

<div class="sp-section-head" style="margin:16px 0 8px"><h2 style="font-size:14px">Ofertas</h2>
<span class="sp-pill flat">${config.offers.length} de ${FEATURED_OFFERS_MAX}</span></div>
<ul class="sp-items" data-drop-group="${dropGroup}">${offers || '<li class="sp-item" data-empty style="grid-template-columns:1fr;color:#857e91;font-size:13px">Nenhuma oferta ainda. Busque e adicione as publicações desta vitrine.</li>'}</ul>
<div class="sp-add-actions" data-picker-actions hidden><button type="button" class="sp-btn primary" data-open-picker data-page="${ctx.pageId}" data-component="${ctx.componentId}" data-group="" data-group-name="${esc(config.title || 'Ofertas selecionadas')}" data-existing="${esc(JSON.stringify(config.offers.map(offer => offer.product_id)))}"${full ? ' disabled' : ''}>${ICON.search} Buscar e adicionar publicações</button>
<small>${full ? `A vitrine já tem ${FEATURED_OFFERS_MAX} ofertas: remova alguma para adicionar outras.` : 'Selecione uma ou várias ofertas.'}</small></div>
<details class="sp-add" data-search="${ctx.pageId}"><summary>${ICON.plus} Adicionar uma publicação</summary>
<form method="post" class="fields">${hidden}<input type="hidden" name="acao" value="vitrine-oferta-adicionar"><input type="hidden" name="product_id" value="" data-search-id>
${searchField('Publicação da vitrine', 'Buscar por nome ou colar /promocao/<slug>')}
<input type="text" name="note" maxlength="${FEATURED_NOTE_MAX}" placeholder="Motivo da escolha (opcional)" aria-label="Motivo da escolha">
<button class="sp-btn primary"${full ? ' disabled' : ''}>${ICON.plus} Adicionar</button></form></details>`;
}

/**
 * Editor do componente dinâmico: um formulário só (título, subtítulo, filtro, ordenação,
 * quantidade e diagramação) e a prévia do que entraria agora.
 * Sem JS tudo funciona: as tags são um campo de texto com slugs separados por vírgula, e a prévia
 * é o único recurso que exige JS — o resto é formulário comum.
 */
function renderDynamicOffers(config: DynamicOffersConfig, ctx: RenderContext): string {
  const hidden = `<input type="hidden" name="component_id" value="${ctx.componentId}">`;
  const filter = config.filter;
  const sorts = DYNAMIC_SORTS.map(option => `<option value="${option.id}"${option.id === config.sort ? ' selected' : ''}>${esc(option.label)}</option>`).join('');
  const modes = DYNAMIC_TAGS_MODES.map(option => `<label class="sp-radio"><input type="radio" name="tags_mode" value="${option.id}"${option.id === filter.tags_mode ? ' checked' : ''}> ${esc(option.label)}</label>`).join('');
  const chips = filter.tags.map(tag => `<span class="sp-chip" data-tag="${esc(tag)}">${esc(tag)}<button type="button" class="sp-x" data-tag-remove aria-label="Remover a tag ${esc(tag)}">×</button></span>`).join('');

  return `<form method="post" class="sp-dyn" data-dirty-form data-dynamic="${ctx.componentId}">${hidden}<input type="hidden" name="acao" value="dinamica-salvar">
<label class="sp-field"><span>Título</span>
<input type="text" name="title" value="${esc(config.title)}" maxlength="${DYNAMIC_TITLE_MAX}" required placeholder="Mais ofertas de volta às aulas" aria-label="Título do componente"></label>
<label class="sp-field"><span>Subtítulo</span>
<input type="text" name="subtitle" value="${esc(config.subtitle)}" maxlength="${DYNAMIC_SUBTITLE_MAX}" placeholder="Atualizadas ao longo do dia" aria-label="Subtítulo do componente">
<small>Opcional. Vazio = o site mostra só o título.</small></label>

<fieldset class="sp-filter"><legend>Filtro</legend>
<p class="sp-help" style="margin:0 0 10px">Os campos preenchidos se somam: uma oferta precisa atender a todos eles.</p>
<label class="sp-field"><span>Termo</span>
<input type="text" name="term" value="${esc(filter.term)}" maxlength="${DYNAMIC_TERM_MAX}" placeholder="mochila" aria-label="Termo da busca">
<small>De ${DYNAMIC_TERM_MIN} a ${DYNAMIC_TERM_MAX} caracteres, como na busca do site.</small></label>
<div class="sp-field" data-tags><span>Tags</span>
<div class="sp-chips" data-tag-chips>${chips}</div>
<span class="sp-search"><input type="text" placeholder="Buscar tag pelo nome" aria-label="Buscar tag" data-tag-input autocomplete="off">
<div class="sp-results" data-tag-results hidden></div></span>
<input type="text" name="tags" value="${esc(filter.tags.join(', '))}" maxlength="420" aria-label="Tags, separadas por vírgula" data-tag-value>
<small>Até ${MAX_DYNAMIC_TAGS} tags, separadas por vírgula. Combinar: <span class="sp-modes">${modes}</span></small></div>
<label class="sp-field"><span>Categoria</span>
<input type="text" name="category" value="${esc(filter.category)}" maxlength="80" placeholder="papelaria" aria-label="Slug da categoria" list="sp-categorias-${ctx.componentId}" data-category-input>
<datalist id="sp-categorias-${ctx.componentId}" data-category-list></datalist>
<small>Slug da categoria, como aparece em /categorias/&lt;slug&gt;.</small></label>
</fieldset>

<div class="sp-row">
<label class="sp-field" style="flex:1"><span>Ordenação</span><select name="sort" aria-label="Ordenação das ofertas">${sorts}</select></label>
<label class="sp-field" style="width:150px"><span>Quantidade</span>
<input type="number" name="limit" value="${config.limit}" min="1" max="${MAX_DYNAMIC_LIMIT}" step="1" aria-label="Quantas ofertas mostrar" data-limit></label>
</div>
${layoutPicker(config.layout, config.limit, true)}

<div class="sp-tools" style="margin-top:14px">
<button class="sp-btn primary" data-dirty-save>${ICON.check} Salvar</button>
<button type="button" class="sp-btn" data-dynamic-preview data-page="${ctx.pageId}">${ICON.eye} Ver prévia</button>
<small class="sp-help">A prévia mostra o que entraria agora. No site, ofertas que já aparecem em outro componente da página não se repetem aqui.</small>
</div>
<div class="sp-preview" data-dynamic-results hidden></div></form>`;
}

const IMAGE_LABEL: Record<SpecialImage, string> = { hero: 'Imagem do topo', og: 'Imagem de compartilhamento (og:image)', card: 'Imagem do card', background: 'Imagem de fundo da página', hero_background: 'Imagem de fundo do texto do cabeçalho' };
const imageHint = (kind: SpecialImage): string => {
  const kb = SPECIAL_LIMITS[kind].maxBytes / 1024;
  if (kind === 'hero') return `JPG, PNG ou WebP, pelo menos ${HERO_MIN_WIDTH} px de largura, até ${kb} KB.`;
  if (kind === 'og') return `JPG, PNG ou WebP com exatamente ${OG_WIDTH}×${OG_HEIGHT} px, até ${kb} KB. É o que aparece ao compartilhar o link.`;
  if (kind === 'background' || kind === 'hero_background') return `JPG, PNG ou WebP, até ${kb} KB. Use uma imagem discreta para manter os textos legíveis.`;
  // O navegador recorta, reduz e converte para WebP antes de enviar, então aqui vale qualquer foto grande.
  return `WebP, PNG ou JPG; o editor recorta no quadrado, reduz para ${CARD_SIZE}×${CARD_SIZE} e converte para WebP (até ${kb} KB), preservando fundo transparente.`;
};

/** Escolha do tipo da imagem do card, já marcada com o que o arquivo atual é. */
function cardKindField(current: string | null): string {
  const kind = cardImageKind(current);
  const option = (value: CardImageKind, label: string, hint: string) =>
    `<label class="sp-kind"><input form="pagina" type="radio" name="card_image_kind" value="${value}"${kind === value ? ' checked' : ''} data-card-kind><span><strong>${label}</strong><small>${hint}</small></span></label>`;
  return `<div class="sp-field"><span>Como a imagem aparece no card</span>
<input form="pagina" type="hidden" name="card_image_kind_touched" value="0" data-card-kind-touched>
<div class="sp-kinds">${option('foto', 'Foto (ocupa a lateral)', 'Preenche a direita do card inteira.')}${option('ilustracao', 'Ilustração (solta no canto)', 'Arte com fundo transparente, sem corte.')}</div>
<small class="sp-help">Na foto, deixe o produto no centro. As laterais podem ser cortadas.</small></div>`;
}

function imageField(kind: SpecialImage, current: string | null, enabled: boolean): string {
  const rule = SPECIAL_LIMITS[kind];
  const label = IMAGE_LABEL[kind];
  return `<div class="sp-field"><span>${label}</span>
<div class="sp-media">${current ? `<img class="preview" src="${esc(mediaSrc(current))}" alt="Imagem atual">` : `<span class="preview" style="display:grid;place-items:center;color:#c3b4e4">${ICON.image}</span>`}
<div class="drop"><input form="pagina" type="file" name="${kind}" accept="${rule.types.join(',')}"${enabled ? '' : ' disabled'} aria-label="${esc(label)}"${kind === 'card' ? ' data-card-file' : ''}>
${current ? `<label class="sp-remove"><input form="pagina" type="checkbox" name="remover_${kind}" value="1"${kind === 'card' ? ' data-card-remove' : ''}> Remover a imagem atual</label>` : ''}
<small class="sp-help"${kind === 'card' ? ' data-card-message' : ''}>${imageHint(kind)}${enabled ? '' : ' Uploads indisponíveis: o bucket de mídia ainda não está ligado a este Manager.'}</small></div></div></div>`;
}

/**
 * Bloco "Na página Especiais": onde a página entra na home /especiais e como fica o card dela.
 * Fica na coluna lateral logo abaixo de "Publicação" porque é a mesma decisão — o que vai ao ar e
 * onde —, e a prévia do card reaproveita o desenho dos cards da listagem.
 */
function homePanel(page: PageRow, uploads: boolean, neighbors: RankNeighbor[]): string {
  const section = listSection(page.list_section), rank = parseListRank(page.list_rank);
  const taken = rankConflict(rank, neighbors);
  const sections = LIST_SECTIONS.map(option =>
    `<option value="${option.id}"${option.id === section ? ' selected' : ''}>${esc(option.label)} — ${esc(option.hint)}</option>`).join('');
  const ranks = [1, 2, 3].map(position => {
    const holder = neighbors.find(neighbor => neighbor.list_rank === position);
    return `<option value="${position}"${position === rank ? ' selected' : ''}>${esc(LIST_RANK_LABEL[position])} (${position})${holder ? ` — hoje é “${esc(cardName(holder))}”` : ''}</option>`;
  }).join('');
  const tint = HEX.test(page.background_color || '') ? ` style="background:${esc(page.background_color)}"` : '';
  const note = String(page.card_note || '').trim();

  return `<section class="card sp-panel">
<h2>Na página Especiais</h2><p class="hint">Como esta página aparece em ${SITE}/especiais.</p>
<label class="sp-check"><input form="pagina" type="checkbox" name="listed" value="1"${page.listed ? ' checked' : ''}> <span>Mostrar na página</span></label>
<p class="sp-help" style="margin:0 0 14px">Desligado, a página continua no ar e no sitemap — só não aparece na lista.</p>
<label class="sp-field"><span>Seção</span><select form="pagina" name="list_section">${sections}</select></label>
<label class="sp-field"><span>Em alta</span><select form="pagina" name="list_rank"><option value=""${rank ? '' : ' selected'}>Não</option>${ranks}</select>
<small>As três posições do bloco “Em alta agora”, no topo da página.</small></label>
${taken ? `<p class="sp-alert warn" style="margin:-6px 0 14px">A posição ${rank} de “Em alta agora” já é de “${esc(cardName(taken))}”, que está publicada. Dá para salvar assim mesmo: o site mostra as duas nessa posição até você mudar uma delas.</p>` : ''}
<label class="sp-field"><span>Nome curto</span><input form="pagina" type="text" name="card_title" maxlength="${CARD_TITLE_MAX}" value="${esc(page.card_title)}" placeholder="Colégio Santo Agostinho" data-card-title><small>O que vai no card. Vazio usa o título da página.</small></label>
<label class="sp-field"><span>Linha de apoio</span><input form="pagina" type="text" name="card_note" maxlength="${CARD_NOTE_MAX}" value="${esc(page.card_note)}" placeholder="1º ao 6º ano" data-card-note-field><small>Opcional, até ${CARD_NOTE_MAX} caracteres.</small></label>
${imageField('card', page.card_image_url, uploads)}
${cardKindField(page.card_image_url)}
<div class="sp-field" style="margin-bottom:0"><span>Prévia do card</span>
${/* O mesmo desenho do site: texto à esquerda e, conforme o tipo, foto ocupando a lateral
     direita inteira ou ilustração solta no canto de baixo. */''}
<div class="sp-card-preview" data-card-preview data-kind="${cardImageKind(page.card_image_url)}"${tint}>
<div class="sp-card-text"><h3 data-card-name>${esc(cardName(page) || 'Sem título')}</h3>
<div class="sp-card-note" data-card-note${note ? '' : ' hidden'}>${esc(note)}</div>
<span class="sp-card-cta">Ver ofertas ›</span></div>
<span class="sp-card-art" data-card-cover>${page.card_image_url ? `<img src="${esc(mediaSrc(page.card_image_url))}" alt="" data-card-image>` : `<span data-card-letter>${esc((cardName(page) || '?').charAt(0).toUpperCase() || '?')}</span>`}</span>
</div></div>
</section>`;
}

type EditorNotices = { error?: string; problems?: string[]; warning?: string; success?: string };
function editorPage(page: PageRow, components: ComponentRow[], offers: Map<string, OfferRow>, uploads: boolean, notices: EditorNotices, now: Date, neighbors: RankNeighbor[]): string {
  const published = page.status === 'published';
  const items = components.flatMap(componentItems);
  const broken = missingOffers(items, offers, now);
  const publicUrl = `${SITE}/especiais/${esc(page.slug)}`;
  const notice = [
    notices.success ? `<div class="sp-alert ok" data-autohide><strong>${esc(notices.success)}</strong>O site atualiza em poucos minutos.</div>` : '',
    notices.warning || '',
    notices.error ? `<div class="sp-alert error"><strong>${esc(notices.error)}</strong></div>` : '',
    notices.problems?.length
      ? `<div class="sp-alert warn"><strong>Faltam dados para publicar</strong><ul>${notices.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul><p style="margin:8px 0 0">A verificação usa o que já está salvo — clique em “Salvar alterações” antes de publicar.</p></div>`
      : '',
  ].join('');

  const blocks = components.map((row, index) => {
    const kind = componentKind(row.type);
    const body = kind
      ? kind.render(kind.parse(row.config), { pageId: page.id, componentId: row.id, offers, now })
      : `<div class="sp-alert warn"><strong>Componente desconhecido (<code>${esc(row.type)}</code>)</strong>Esta versão do Manager não sabe editá-lo; o conteúdo foi preservado.</div>`;
    return `<section class="card sp-component" id="c${row.id}">
<header><span class="mark">${ICON.list}</span><div style="flex:1;min-width:0"><h3>${esc(kind?.label || row.type)}</h3><small>${esc(kind?.hint || '')}</small></div>
<div class="sp-tools">
<form method="post"><input type="hidden" name="acao" value="componente-mover"><input type="hidden" name="component_id" value="${row.id}"><input type="hidden" name="direcao" value="-1">${iconButton(ICON.up, 'Subir componente', index === 0 ? ' disabled' : '')}</form>
<form method="post"><input type="hidden" name="acao" value="componente-mover"><input type="hidden" name="component_id" value="${row.id}"><input type="hidden" name="direcao" value="1">${iconButton(ICON.down, 'Descer componente', index === components.length - 1 ? ' disabled' : '')}</form>
<form method="post" data-confirm="Remover este componente e todo o seu conteúdo?"><input type="hidden" name="acao" value="componente-remover"><input type="hidden" name="component_id" value="${row.id}"><button class="sp-btn icon danger" title="Remover componente" aria-label="Remover componente">${ICON.trash}</button></form>
</div></header><div class="inner">${body}</div></section>`;
  }).join('');

  const addComponent = Object.entries(COMPONENT_KINDS)
    .map(([type, kind]) => `<form method="post"><input type="hidden" name="acao" value="componente-adicionar"><input type="hidden" name="tipo" value="${esc(type)}"><button class="sp-btn">${ICON.plus} ${esc(kind.label)}</button></form>`)
    .join('');

  // Um formulário só para a página inteira: os campos ficam em duas colunas e o botão "Salvar" mora na
  // barra fixa, ligado pelo atributo form=. Os formulários dos componentes continuam separados.
  return `<a class="back-link" href="/especiais">← Especiais</a>
<form id="pagina" method="post" enctype="multipart/form-data" data-page-form><input type="hidden" name="acao" value="salvar"></form>
<div class="sp-bar">
<div class="who"><span class="sp-pill ${published ? 'live' : 'draft'}">${published ? 'Publicada' : 'Rascunho'}</span>
<div style="min-width:0"><strong data-page-title>${esc(page.title || 'Novo especial')}</strong>
<small>${items.length} ${items.length === 1 ? 'item' : 'itens'}${broken ? ` · ${broken} sem oferta ativa` : ''} · salva ${esc(since(page.updated_at))}</small></div>
<span class="sp-dirty" data-dirty-flag>Alterações não salvas</span></div>
<div class="sp-tools">
<a class="sp-btn" href="${esc(previewUrl(page))}" target="_blank" rel="noopener">${ICON.eye} Prévia</a>
${published
      ? `<a class="sp-btn" href="${esc(freshUrl(page))}" target="_blank" rel="noopener">${ICON.external} Ver no site</a><form method="post" data-confirm="Tirar a página do ar e voltar para rascunho?"><input type="hidden" name="acao" value="rascunho"><button class="sp-btn">Voltar para rascunho</button></form>`
      : '<form method="post"><input type="hidden" name="acao" value="publicar"><button class="sp-btn">Publicar</button></form>'}
<button class="sp-btn primary" form="pagina">${ICON.check} Salvar alterações</button>
</div></div>
${notice}
<div class="sp-layout">
<div>
<section class="card sp-panel">
<h2>Conteúdo</h2><p class="hint">É o que o visitante lê no topo da página.</p>
<label class="sp-field"><span>Título (H1)</span><input form="pagina" type="text" name="title" maxlength="120" value="${esc(page.title)}" placeholder="Lista de material do Colégio Santo Agostinho 2027" data-title-field></label>
<div class="sp-two">
<label class="sp-field"><span>Etiqueta</span><input form="pagina" type="text" name="label" maxlength="40" value="${esc(page.label)}" placeholder="Volta às aulas"><small>Texto pequeno acima do título.</small></label>
<label class="sp-field"><span>Endereço (slug)</span><input form="pagina" type="text" name="slug" maxlength="${SLUG_MAX}" value="${esc(page.slug)}" data-slug-field><small>${SITE}/especiais/&lt;slug&gt;.${published ? ' Trocar o endereço de uma página publicada quebra o link antigo.' : ' Minúsculas, números e hífens.'}</small></label>
</div>
<label class="sp-field"><span>Descrição</span><textarea form="pagina" name="description" maxlength="600" placeholder="Explique em uma ou duas frases para que serve a página.">${esc(page.description)}</textarea></label>
<label class="sp-field" style="margin-bottom:0"><span>Aviso</span><textarea form="pagina" name="notice" maxlength="300" placeholder="Página independente, sem vínculo com a escola.">${esc(page.notice)}</textarea><small>Linha miúda abaixo dos botões do topo.</small></label>
</section>

<section class="card sp-panel"><h2>Aparência do cabeçalho</h2><p class="hint">Personalize a área do título e a posição da imagem principal.</p>
${imageField('hero', page.hero_image_url, uploads)}
<label class="sp-field"><span>Texto alternativo da imagem principal</span><input form="pagina" name="hero_image_alt" maxlength="160" value="${esc(page.hero_image_alt)}" placeholder="Descreva a imagem"></label>
<label class="sp-field"><span>Cor de fundo da imagem principal</span><input form="pagina" name="background_color" maxlength="7" pattern="#[0-9a-fA-F]{6}" value="${esc(page.background_color)}" placeholder="#FFD166"><small>Também usada na cor do card de Especiais.</small></label>
<label class="sp-field"><span>Posição da imagem principal</span><select form="pagina" name="hero_image_placement">${[['right','À direita do texto'],['left','À esquerda do texto'],['top','Acima do texto'],['bottom','Abaixo do texto']].map(([v,l]) => `<option value="${v}"${(page.hero_image_placement || 'right') === v ? ' selected' : ''}>${l}</option>`).join('')}</select><small>Nas opções laterais, em telas pequenas a imagem aparece acima do texto.</small></label>
<label class="sp-field"><span>Cor de fundo do texto</span><input form="pagina" name="hero_content_background_color" maxlength="7" pattern="#[0-9a-fA-F]{6}" value="${esc(page.hero_content_background_color)}" placeholder="#FFFFFF"><small>Opcional, no formato #RRGGBB. O contraste do texto se ajusta automaticamente.</small></label>
<label class="sp-field"><span>Estilo do fundo do texto</span><select form="pagina" name="hero_content_background_style"><option value="ruled"${!['solid','fade'].includes(page.hero_content_background_style || '') ? ' selected' : ''}>Pautado (padrão)</option><option value="solid"${page.hero_content_background_style === 'solid' ? ' selected' : ''}>Cor lisa</option><option value="fade"${page.hero_content_background_style === 'fade' ? ' selected' : ''}>Cor com transição suave para a imagem</option></select><small>A transição suaviza a borda da imagem principal, mantendo o contraste do texto. A imagem de fundo do texto substitui as linhas.</small></label>
${imageField('hero_background', page.hero_content_background_image_url, uploads)}
</section>

<div class="sp-section-head"><h2>Componentes</h2><div class="sp-tools">${addComponent}</div></div>
${blocks || `<div class="sp-empty"><strong>Nenhum componente ainda</strong><p>Uma página especial é montada com componentes. Comece pela lista de compras: grupos de itens com preço, loja e “já tenho”.</p><div class="sp-tools" style="justify-content:center">${addComponent}</div></div>`}
</div>

<aside class="sp-side">
<section class="card sp-panel">
<h2>Publicação</h2>
<div class="sp-kv"><span>Status</span><strong>${published ? 'Publicada' : 'Rascunho'}</strong></div>
<div class="sp-kv"><span>Itens</span><strong>${items.length}${broken ? ` · ${broken} sem oferta` : ''}</strong></div>
<div class="sp-kv"><span>Atualizada</span><strong title="${esc(when(page.updated_at))}">${esc(since(page.updated_at))}</strong></div>
<div class="sp-kv"><span>Publicada em</span><strong title="${esc(when(page.published_at))}">${page.published_at ? esc(since(page.published_at)) : 'nunca'}</strong></div>
<p class="sp-help" style="margin:12px 0 4px">${published ? 'Endereço público' : 'Link de prévia (só quem tem o link vê o rascunho)'}</p>
<div class="sp-url"><code data-copy-value="${published ? publicUrl : esc(previewUrl(page))}">${published ? publicUrl : esc(previewUrl(page))}</code>
<button type="button" class="sp-btn icon" data-copy title="Copiar link" aria-label="Copiar link">${ICON.copy}</button></div>
</section>

${homePanel(page, uploads, neighbors)}

<details class="card sp-panel" open><summary>Fundo da página</summary>
<p class="hint">Personalize o fundo atrás do conteúdo. A cor do topo continua independente.</p>
<label class="sp-field"><span>Cor do fundo</span><input form="pagina" type="text" name="page_background_color" maxlength="7" pattern="#[0-9a-fA-F]{6}" value="${esc(page.page_background_color)}" placeholder="#F6F6FA"><small>Opcional, no formato #RRGGBB.</small></label>
${imageField('background', page.page_background_image_url, uploads)}
<label class="sp-field"><span>Repetição</span><select form="pagina" name="page_background_repeat"><option value="no-repeat"${page.page_background_repeat !== 'repeat' ? ' selected' : ''}>Não repetir</option><option value="repeat"${page.page_background_repeat === 'repeat' ? ' selected' : ''}>Repetir</option></select></label>
<div class="sp-two"><label class="sp-field"><span>Posição horizontal</span><select form="pagina" name="page_background_position_x">${[['left','Esquerda'],['center','Centro'],['right','Direita']].map(([v,l]) => `<option value="${v}"${(page.page_background_position_x || 'center') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
<label class="sp-field"><span>Posição vertical</span><select form="pagina" name="page_background_position_y">${[['top','Topo'],['center','Centro'],['bottom','Fundo']].map(([v,l]) => `<option value="${v}"${(page.page_background_position_y || 'top') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label></div>
</details>

<details class="card sp-panel"><summary>SEO e Open Graph</summary>
<p class="hint" style="margin-top:-6px">Campos vazios usam o título, a descrição e a imagem do topo.</p>
<label class="sp-field"><span>Título SEO</span><input form="pagina" type="text" name="seo_title" maxlength="70" value="${esc(page.seo_title)}" placeholder="Vazio usa o título da página"></label>
<label class="sp-field"><span>Descrição SEO</span><textarea form="pagina" name="seo_description" maxlength="200">${esc(page.seo_description)}</textarea></label>
<label class="sp-field"><span>Título Open Graph</span><input form="pagina" type="text" name="og_title" maxlength="90" value="${esc(page.og_title)}"></label>
<label class="sp-field"><span>Descrição Open Graph</span><textarea form="pagina" name="og_description" maxlength="200">${esc(page.og_description)}</textarea></label>
${imageField('og', page.og_image, uploads)}
</details>
</aside>
</div>
<dialog class="sp-picker" data-picker aria-labelledby="sp-picker-title" aria-describedby="sp-picker-help">
<div class="sp-picker-shell"><div class="sp-picker-head"><div><h2 id="sp-picker-title">Adicionar publicações</h2><p id="sp-picker-help">Pesquise ofertas e selecione as que deseja adicionar em <strong data-picker-group></strong>.</p></div><button type="button" class="sp-btn icon" data-picker-close aria-label="Fechar">✕</button></div>
<div class="sp-picker-search"><input type="search" maxlength="500" data-picker-query aria-label="Pesquisar publicações" placeholder="Busque por produto ou cole o link da oferta" autocomplete="off"><button type="button" class="sp-btn" data-picker-search>${ICON.search} Buscar</button></div>
<div class="sp-selected" data-picker-selected aria-label="Publicações selecionadas"></div>
<div class="sp-picker-body"><div class="sp-picker-state" data-picker-state role="status" aria-live="polite">Digite pelo menos 2 caracteres para buscar.</div><div class="sp-picker-results" data-picker-results></div></div>
<div class="sp-picker-foot"><span data-picker-count aria-live="polite">Nenhuma publicação selecionada</span><div class="sp-tools"><button type="button" class="sp-btn" data-picker-close>Cancelar</button><form method="post" data-picker-form><input type="hidden" name="acao" value="itens-adicionar-publicacoes"><input type="hidden" name="component_id" data-picker-component><input type="hidden" name="group_id" data-picker-group-id><input type="hidden" name="product_ids" data-picker-ids><button class="sp-btn primary" data-picker-submit disabled>Adicionar selecionadas</button></form></div></div></div></dialog>`;
}

async function listPage(env: Env, url: URL, headers: Record<string, string>): Promise<Response> {
  const [pages, components] = await Promise.all([
    env.CATALOG_DB.prepare('SELECT id,slug,status,title,updated_at,preview_token,hero_image_url,background_color,list_section,list_rank,listed FROM special_pages ORDER BY updated_at DESC')
      .all<{ id: number; slug: string; status: string; title: string; updated_at: string; preview_token: string; hero_image_url: string | null; background_color: string | null; list_section: string | null; list_rank: number | null; listed: number }>(),
    env.CATALOG_DB.prepare('SELECT id,page_id,type,position,config FROM special_components ORDER BY page_id,position').all<ComponentRow>(),
  ]);
  const byPage = new Map<number, SpecialItem[]>();
  for (const row of components.results) byPage.set(row.page_id, [...(byPage.get(row.page_id) || []), ...componentItems(row)]);
  const offers = await loadOffers(env, Array.from(byPage.values()).flat().map(item => item.product_id || '').filter(Boolean));
  const now = new Date();
  const notice = url.searchParams.has('salvo')
    ? '<div class="sp-alert ok" data-autohide><strong>Página salva.</strong></div>'
    : url.searchParams.has('publicado') ? '<div class="sp-alert ok" data-autohide><strong>Página publicada.</strong>O site atualiza em instantes.</div>' : '';

  const total = pages.results.length;
  const live = pages.results.filter(page => page.status === 'published').length;
  let itemsTotal = 0, brokenTotal = 0;

  const cards = pages.results.map(page => {
    const items = byPage.get(page.id) || [], broken = missingOffers(items, offers, now);
    itemsTotal += items.length;
    brokenTotal += broken;
    const published = page.status === 'published', rank = parseListRank(page.list_rank);
    // Capa: a imagem do topo da própria página. Foto de produto não serve de capa (recorta mal e muda sozinha).
    const tint = /^#[0-9a-fA-F]{6}$/.test(page.background_color || '') ? ` style="background:${esc(page.background_color)}"` : '';
    return `<article class="card sp-page-card" data-page-card data-status="${published ? 'published' : 'draft'}" data-text="${esc(`${page.title} ${page.slug}`.toLowerCase())}">
<a class="sp-cover" href="/especiais/${page.id}" aria-label="Editar ${esc(page.title || 'sem título')}"${tint}>${page.hero_image_url ? `<img src="${esc(mediaSrc(page.hero_image_url))}" alt="" loading="lazy">` : `<span>${esc((page.title || '?').trim().charAt(0).toUpperCase() || '?')}</span>`}</a>
<div class="body">
<div class="sp-meta" style="justify-content:space-between"><span class="sp-pill ${published ? 'live' : 'draft'}">${published ? 'Publicada' : 'Rascunho'}</span><span title="${esc(when(page.updated_at))}">${esc(since(page.updated_at))}</span></div>
<h3><a href="/especiais/${page.id}" style="text-decoration:none;color:inherit">${esc(page.title || 'Sem título')}</a></h3>
<div class="sp-slug">/especiais/${esc(page.slug)}</div>
<div class="sp-meta">${page.listed ? `<span class="sp-pill flat">${esc(sectionLabel(page.list_section))}</span>` : '<span class="sp-pill warn">Fora da página Especiais</span>'}${rank ? `<span class="sp-pill live">Em alta · ${esc(LIST_RANK_LABEL[rank])}</span>` : ''}</div>
<div class="sp-meta">${items.length} ${items.length === 1 ? 'item' : 'itens'}${broken ? ` <span class="sp-pill danger">${broken} sem oferta</span>` : items.length ? ' <span class="sp-pill live">ofertas em dia</span>' : ''}</div>
<div class="sp-card-actions"><a class="sp-btn primary sm" href="/especiais/${page.id}">Editar</a>
<a class="sp-btn sm" href="${esc(published ? freshUrl(page) : previewLink(page.slug, page.preview_token))}" target="_blank" rel="noopener">${published ? ICON.external : ICON.eye} ${published ? 'Ver no site' : 'Prévia'}</a></div>
</div></article>`;
  }).join('');

  const stats = `<section class="stats" style="grid-template-columns:repeat(4,1fr)">
<div class="card stat"><small>Páginas</small><strong>${total}</strong></div>
<div class="card stat"><small>Publicadas</small><strong>${live}</strong></div>
<div class="card stat"><small>Rascunhos</small><strong>${total - live}</strong></div>
<div class="card stat"><small>Itens sem oferta</small><strong>${brokenTotal}<span style="font-size:13px;font-weight:600;color:#857e91"> / ${itemsTotal}</span></strong></div>
</section>`;

  return new Response(wrap(`<div class="page-heading"><div><div class="page-kicker">Site</div><h1>Especiais</h1>
<p>Páginas temáticas em <code>${SITE}/especiais/&lt;slug&gt;</code>, montadas com componentes. Rascunho só aparece pelo link de prévia.</p></div>
<form method="post" action="/especiais"><input type="hidden" name="acao" value="novo"><button class="sp-btn primary">${ICON.plus} Novo especial</button></form></div>
${notice}
${total ? stats : ''}
${total > 2 ? `<div class="sp-toolbar" data-filters hidden>
<input type="search" placeholder="Buscar por título ou endereço…" aria-label="Buscar página especial" data-filter-text>
<div class="sp-chips" role="group" aria-label="Filtrar por status">
<button type="button" class="sp-chip" data-filter-status="all" aria-pressed="true">Todas</button>
<button type="button" class="sp-chip" data-filter-status="published" aria-pressed="false">Publicadas</button>
<button type="button" class="sp-chip" data-filter-status="draft" aria-pressed="false">Rascunhos</button>
</div><span class="sp-meta" data-filter-count></span></div>` : ''}
${total
      ? `<div class="sp-cards">${cards}</div><div class="sp-empty" data-no-results hidden><strong>Nada com esse filtro</strong><p>Tente outro termo ou volte para “Todas”.</p></div>`
      : `<div class="sp-empty"><strong>Nenhuma página especial ainda</strong><p>Páginas especiais reúnem ofertas em uma lista pronta — como a lista de material da escola. Crie a primeira e monte a lista de compras.</p>
<form method="post" action="/especiais"><input type="hidden" name="acao" value="novo"><button class="sp-btn primary">${ICON.plus} Criar o primeiro especial</button></form></div>`}`, 'Especiais'), { headers });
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
  const [offers, neighbors] = await Promise.all([
    loadOffers(env, components.flatMap(componentItems).map(item => item.product_id || '')),
    // Quem já ocupa cada posição de "Em alta agora": só páginas publicadas e listadas disputam o bloco.
    env.CATALOG_DB.prepare("SELECT id,title,card_title,list_rank FROM special_pages WHERE status='published' AND listed=1 AND list_rank IS NOT NULL AND id<>? ORDER BY list_rank").bind(page.id).all<RankNeighbor>(),
  ]);
  return new Response(wrap(editorPage(page, components, offers, !!env.CATEGORY_MEDIA, notices, new Date(), neighbors.results), page.title || 'Especial'), { status, headers });
}

const str = (form: FormData, field: string, max: number) => String(form.get(field) ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const HEX = /^#[0-9a-fA-F]{6}$/;

async function storeImage(env: Env, slug: string, kind: SpecialImage, file: File, cardKind?: CardImageKind): Promise<{ url: string } | { error: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer()), checked = checkSpecialMedia(kind, bytes);
  if (!checked.ok) return { error: checked.error };
  // Sem escolha explícita de quem está enviando, o tipo do card sai da transparência do arquivo.
  const key = await specialMediaKey(slug, kind, bytes, checked.file.ext, kind === 'card' ? cardKind ?? detectCardImageKind(bytes) : undefined);
  await env.CATEGORY_MEDIA!.put(key, bytes, { httpMetadata: { contentType: checked.file.type } });
  return { url: specialMediaUrl(key) };
}

/**
 * Troca foto↔ilustração sem reenviar: copia o arquivo com o nome novo, devolve a URL e só então
 * quem chamou apaga a antiga — se a cópia falhar, a página continua apontando para a imagem que
 * existe. O R2 do Workers não copia no servidor, mas o card tem no máximo 40 KB.
 */
async function recardImage(env: Env, url: string, next: CardImageKind): Promise<{ url: string } | null> {
  const from = specialKeyFromUrl(url), to = cardKeyAs(url, next);
  if (!from || !to || !env.CATEGORY_MEDIA) return null;
  const object = await env.CATEGORY_MEDIA.get(from);
  if (!object) return null;
  await env.CATEGORY_MEDIA.put(to, await object.arrayBuffer(), { httpMetadata: { contentType: object.httpMetadata?.contentType || 'image/webp' } });
  return { url: specialMediaUrl(to) };
}

async function savePage(env: Env, page: PageRow, components: ComponentRow[], form: FormData, headers: Record<string, string>): Promise<Response> {
  const title = str(form, 'title', 120);
  const slug = normalizeSlug(str(form, 'slug', SLUG_MAX));
  const background = str(form, 'background_color', 7).toUpperCase();
  const pageBackground = str(form, 'page_background_color', 7).toUpperCase();
  const heroContentColor = str(form, 'hero_content_background_color', 7).toUpperCase();
  const heroContentStyle = str(form, 'hero_content_background_style', 20) || 'ruled';
  const heroPlacement = str(form, 'hero_image_placement', 20) || 'right';
  const repeat = str(form, 'page_background_repeat', 20) || 'no-repeat';
  const positionX = str(form, 'page_background_position_x', 20) || 'center';
  const positionY = str(form, 'page_background_position_y', 20) || 'top';
  const fail = (message: string, status = 400) => renderEditor(env, page, components, { error: message }, headers, status);
  if (!slug) return fail('Informe o endereço (slug) da página.');
  if (!isValidSlug(slug)) return fail('Endereço inválido. Use letras minúsculas, números e hífens.');
  if (background && !HEX.test(background)) return fail('Cor de fundo inválida. Use o formato #RRGGBB.');
  if (pageBackground && !HEX.test(pageBackground)) return fail('Cor do fundo da página inválida. Use #RRGGBB.');
  if (heroContentColor && !HEX.test(heroContentColor)) return fail('Cor do cabeçalho inválida. Use #RRGGBB.');
  if (!['ruled','solid','fade'].includes(heroContentStyle) || !['left','right','top','bottom'].includes(heroPlacement)) return fail('Opções do cabeçalho inválidas.');
  if (!(PAGE_BACKGROUND_OPTIONS.repeat as readonly string[]).includes(repeat) || !(PAGE_BACKGROUND_OPTIONS.x as readonly string[]).includes(positionX) || !(PAGE_BACKGROUND_OPTIONS.y as readonly string[]).includes(positionY)) return fail('Opções de fundo da página inválidas.');
  if (await env.CATALOG_DB.prepare('SELECT 1 FROM special_pages WHERE slug=? AND id<>?').bind(slug, page.id).first()) return fail('Já existe uma página especial com este endereço.', 409);

  // Página publicada + endereço novo: grava o resto agora e pede confirmação explícita para trocar o link.
  const needsSlugConfirmation = page.status === 'published' && slug !== page.slug && form.get('confirmar_slug') !== '1';
  const nextSlug = needsSlugConfirmation ? page.slug : slug;

  const images: Record<SpecialImage, string | null> = { hero: page.hero_image_url, og: page.og_image, card: page.card_image_url, background: page.page_background_image_url, hero_background: page.hero_content_background_image_url }, obsolete: string[] = [];
  // O tipo do card só manda quando a pessoa mexeu no botão (o editor marca isso) ou quando o valor
  // enviado difere do da imagem atual — sem JS é só por aí que dá para saber que ela trocou.
  // Nos outros casos quem decide é a transparência do arquivo enviado.
  const sentCardKind = form.get('card_image_kind');
  const chosenCardKind = (sentCardKind === 'foto' || sentCardKind === 'ilustracao')
    && (form.get('card_image_kind_touched') === '1' || sentCardKind !== cardImageKind(page.card_image_url))
    ? sentCardKind as CardImageKind : null;
  for (const kind of SPECIAL_IMAGES) {
    const file = form.get(kind), remove = form.get(`remover_${kind}`) === '1', old = images[kind];
    if (file instanceof File && file.size > 0) {
      if (!env.CATEGORY_MEDIA) return fail('Uploads indisponíveis: o bucket de mídia ainda não está ligado a este Manager.', 503);
      const saved = await storeImage(env, nextSlug, kind, file, kind === 'card' ? chosenCardKind ?? undefined : undefined);
      if ('error' in saved) return fail(saved.error);
      images[kind] = saved.url;
      if (old && old !== saved.url) obsolete.push(old);
    } else if (remove && old) { images[kind] = null; obsolete.push(old); }
    else if (kind === 'card' && old && chosenCardKind && chosenCardKind !== cardImageKind(old)) {
      const moved = await recardImage(env, old, chosenCardKind);
      if (!moved) return fail('Não foi possível trocar o tipo da imagem do card. Envie a imagem de novo.');
      images.card = moved.url;
      obsolete.push(old);
    }
  }

  const now = new Date().toISOString();
  await env.CATALOG_DB.prepare(`UPDATE special_pages SET slug=?,title=?,label=?,description=?,notice=?,hero_image_url=?,hero_image_alt=?,background_color=?,seo_title=?,seo_description=?,og_title=?,og_description=?,og_image=?,list_section=?,list_rank=?,card_title=?,card_note=?,card_image_url=?,listed=?,page_background_color=?,page_background_image_url=?,page_background_repeat=?,page_background_position_x=?,page_background_position_y=?,hero_content_background_color=?,hero_content_background_image_url=?,hero_content_background_style=?,hero_image_placement=?,updated_at=? WHERE id=?`)
    .bind(nextSlug, title, str(form, 'label', 40) || null, str(form, 'description', 600) || null, str(form, 'notice', 300) || null,
      images.hero, str(form, 'hero_image_alt', 160) || null, background || null, str(form, 'seo_title', 70) || null, str(form, 'seo_description', 200) || null,
      str(form, 'og_title', 90) || null, str(form, 'og_description', 200) || null, images.og,
      // Posição repetida em "Em alta agora" só rende aviso na tela: aqui grava o que foi pedido.
      listSection(str(form, 'list_section', 20)), parseListRank(str(form, 'list_rank', 4)),
      str(form, 'card_title', CARD_TITLE_MAX) || null, str(form, 'card_note', CARD_NOTE_MAX) || null, images.card,
      form.get('listed') === '1' ? 1 : 0, pageBackground || null, images.background, repeat, positionX, positionY, heroContentColor || null, images.hero_background, heroContentStyle, heroPlacement, now, page.id).run();
  if (env.CATEGORY_MEDIA) for (const old of obsolete) { const key = specialKeyFromUrl(old); if (key) await env.CATEGORY_MEDIA.delete(key).catch(e => console.error('Falha ao apagar mídia antiga do especial', key, e)); }

  if (!needsSlugConfirmation) return redirect(`/especiais/${page.id}?salvo=1`);
  const fresh = (await env.CATALOG_DB.prepare(`SELECT ${PAGE_COLUMNS} FROM special_pages WHERE id=?`).bind(page.id).first<PageRow>())!;
  const warning = `<div class="sp-alert warn"><strong>Confirme a troca do endereço</strong>
<p>O restante das alterações já foi salvo. Esta página está publicada em <code>/especiais/${esc(page.slug)}</code>; ao mudar para <code>/especiais/${esc(slug)}</code>, <strong>o link antigo deixa de funcionar</strong>: quem salvou ou compartilhou o endereço anterior vai ver a página de erro, e os buscadores levam dias para reindexar.</p>
<div class="sp-tools"><form method="post"><input type="hidden" name="acao" value="trocar-endereco"><input type="hidden" name="slug" value="${esc(slug)}"><input type="hidden" name="confirmar_slug" value="1"><button class="sp-btn danger">Trocar para /especiais/${esc(slug)}</button></form>
<a class="sp-btn" href="/especiais/${page.id}">Manter /especiais/${esc(page.slug)}</a></div></div>`;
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
const COMPONENT_ACTIONS: Record<string, true> = {
  'itens-adicionar-publicacoes': true, nota: true, 'grupo-adicionar': true, 'grupo-renomear': true, 'grupo-mover': true, 'grupo-remover': true,
  'item-adicionar': true, 'item-salvar': true, 'item-vincular': true, 'item-desvincular': true, 'item-mover': true, 'item-realocar': true, 'item-remover': true,
  'vitrine-salvar': true, 'vitrine-oferta-adicionar': true, 'vitrine-oferta-salvar': true, 'vitrine-oferta-mover': true, 'vitrine-oferta-realocar': true, 'vitrine-oferta-remover': true,
  'dinamica-salvar': true,
};
const PRODUCT_ACTIONS: Record<string, true> = { 'item-adicionar': true, 'item-vincular': true, 'vitrine-oferta-adicionar': true };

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
  if (action === 'itens-adicionar-publicacoes') {
    if (current.type !== 'shopping_list' && current.type !== 'featured_offers') return fail('Este componente não aceita publicações.');
    let ids: unknown;
    try { ids = JSON.parse(String(form.get('product_ids') || '')); } catch { return fail('Seleção de publicações inválida.'); }
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some(id => typeof id !== 'string' || !id.trim() || id.length > 120)) return fail('Selecione entre 1 e 50 publicações válidas.');
    const uniqueIds = [...new Set(ids as string[])], resolved = await loadOffers(env, uniqueIds);
    if (resolved.size !== uniqueIds.length) return fail('Uma publicação não está mais disponível. Atualize a busca e tente novamente.', 409);
    const chosen = uniqueIds.map(id => resolved.get(id)!);
    const result = current.type === 'featured_offers'
      ? addOffersToFeatured(parseFeaturedOffers(current.config), chosen)
      : addOffersToGroup(parseShoppingList(current.config), String(form.get('group_id') || ''), chosen);
    if ('error' in result) return fail(result.error);
    if (result.added) {
      const changed = await env.CATALOG_DB.batch([
        env.CATALOG_DB.prepare('UPDATE special_components SET config=?,updated_at=? WHERE id=? AND page_id=? AND config=?').bind(kind.serialize(result.config), now, current.id, page.id, current.config),
        env.CATALOG_DB.prepare('UPDATE special_pages SET updated_at=? WHERE id=?').bind(now, page.id),
      ]);
      if (!changed[0].meta.changes) return fail('A lista foi alterada em outra sessão. Atualize a página e tente novamente.', 409);
    }
    return redirect(`/especiais/${page.id}?adicionados=${result.added}&existentes=${result.skipped}#c${current.id}`);
  }
  const values: Record<string, string> = {};
  for (const [key, value] of form.entries()) if (typeof value === 'string') values[key] = value;
  if (PRODUCT_ACTIONS[action]) {
    const resolved = await resolveProduct(env, values);
    if ('error' in resolved) return fail(resolved.error);
  }
  // Tag ou categoria que não existe não é gravada: o filtro apontaria para o vazio para sempre.
  if (action === 'dinamica-salvar') {
    const next = readDynamicFields(parseDynamic(current.config), values);
    if ('error' in next) return fail(next.error);
    const check = await resolveDynamicFilter(env, next.filter);
    if ('error' in check) return fail(check.error);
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

/** Busca compartilhada pelo editor e pelo MCP. Loja aceita ID ou nome exato. */
export async function findSpecialPublications(env: Env, query: string, store = '', limit = 12): Promise<OfferRow[]> {
  query = query.trim().slice(0, 500);
  if (query.length < 2) return [];
  limit = Math.max(1, Math.min(20, Math.trunc(limit)));
  const storeSql = store ? ' AND (CAST(s.id AS TEXT)=? OR lower(s.name)=lower(?))' : '';
  const storeBinds = store ? [store,store] : [];
  const slug = parsePromotionSlug(query);
  const rows: OfferRow[] = [];
  if (slug) {
    const found = await env.CATALOG_DB.prepare(`${OFFER_SELECT} AND cl.slug=?${storeSql}`).bind(slug,...storeBinds).first<OfferRow>();
    if (found) rows.push(found);
  }
  if (!/^https?:\/\//i.test(query) && !query.includes('/')) {
    const match = publicationMatch(query);
    if (match) {
      const byName = await env.CATALOG_DB.prepare(`SELECT cl.publish_on,cl.product_id,cl.slug,p.name,COALESCE(p.picture,'') AS picture,p.discounted_price AS price,COALESCE(p.full_price,0) AS full_price,s.name AS store_name,COALESCE(cl.offer_status,pb.offer_status) AS offer_status,pb.expired_at,COALESCE(pb.last_checked_at,cl.publish_on) AS last_checked_at FROM products p CROSS JOIN catalog_latest cl ON cl.product_id=p.id JOIN publishings pb ON pb.id=cl.publishing_id LEFT JOIN stores s ON s.id=cl.store_id WHERE p.deleted_at IS NULL AND pb.deleted_at IS NULL AND p.rowid IN (SELECT rowid FROM products_fts WHERE products_fts MATCH ?)${storeSql} ORDER BY cl.publish_on DESC,cl.publishing_id DESC LIMIT ?`).bind(match,...storeBinds,limit).all<OfferRow>();
      for (const row of byName.results) if (!rows.some(existing => existing.product_id === row.product_id)) rows.push(row);
    }
  }
  return rows.slice(0,limit);
}

/** Tags e categorias para o autocompletar do componente dinâmico. */
async function searchTaxonomyRoute(env: Env, url: URL): Promise<Response> {
  const type = url.searchParams.get('tipo') === 'categoria' ? 'category' : 'tag';
  const results = await searchTaxonomy(env, url.searchParams.get('q') || '', type, 12);
  return Response.json({ results }, { headers: { 'Cache-Control': 'no-store' } });
}

/** Prévia do componente dinâmico: as mesmas regras do site, sem gravar nada. */
async function previewDynamic(env: Env, url: URL): Promise<Response> {
  const values: Record<string, string> = {};
  for (const [key, value] of url.searchParams) values[key] = value;
  const blank = COMPONENT_KINDS.dynamic_offers.blank() as DynamicOffersConfig;
  const config = readDynamicFields({ ...blank, title: values.title || 'Prévia' }, { ...values, title: values.title || 'Prévia' });
  if ('error' in config) return Response.json({ error: config.error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  const check = await resolveDynamicFilter(env, config.filter);
  if ('error' in check) return Response.json({ error: check.error }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  const now = new Date();
  const rows = await searchDynamicOffers(env, config, check.resolved, now);
  return Response.json({
    filter: describeDynamicFilter(config.filter),
    warning: dynamicCostWarning(config, check.resolved) || null,
    results: rows.map(row => ({
      product_id: String(row.product_id), name: row.name, slug: row.slug, picture: row.picture,
      store: row.store_name, price: money(row.price), state: offerState(row, now), state_label: OFFER_STATE_LABEL[offerState(row, now)],
    })),
  }, { headers: { 'Cache-Control': 'no-store' } });
}

async function searchPublications(env: Env, url: URL): Promise<Response> {
  const tipo = url.searchParams.get('tipo') || '';
  if (tipo === 'tag' || tipo === 'categoria') return await searchTaxonomyRoute(env, url);
  if (tipo === 'dinamica') return await previewDynamic(env, url);
  const query = (url.searchParams.get('q') || '').trim().slice(0, 500);
  const rows = await findSpecialPublications(env,query);
  const now = new Date();
  return Response.json({ results: rows.map(row => ({
    product_id: String(row.product_id), name: row.name, slug: row.slug, picture: row.picture,
    store: row.store_name, price: money(row.price), state: offerState(row, now), state_label: OFFER_STATE_LABEL[offerState(row, now)],
  })) }, { headers: { 'Cache-Control': 'no-store' } });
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
      const bulk = /^\d{1,2}$/.test(url.searchParams.get('adicionados') || '') ? Number(url.searchParams.get('adicionados')) : null;
      const skipped = /^\d{1,2}$/.test(url.searchParams.get('existentes') || '') ? Number(url.searchParams.get('existentes')) : 0;
      const success = bulk !== null ? `${bulk} ${bulk === 1 ? 'publicação adicionada' : 'publicações adicionadas'}${skipped ? `; ${skipped} já ${skipped === 1 ? 'estava' : 'estavam'} na lista` : ''}.` : url.searchParams.has('salvo') ? 'Página salva.' : url.searchParams.has('publicado') ? 'Página publicada.' : url.searchParams.has('rascunho') ? 'A página voltou para rascunho e saiu do ar.' : undefined;
      // Acabou de publicar e o card da home está incompleto: avisa o que falta, sem desfazer nada.
      const card = url.searchParams.has('publicado') ? homeCardWarning(page) : '';
      const warning = card ? `<div class="sp-alert warn"><strong>Card incompleto na página Especiais</strong>${esc(card)}</div>` : undefined;
      return await renderEditor(env, page, components, { success, warning }, headers);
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
      const problems = publishProblems({ title: page.title, slug: page.slug, description: page.description, items: pageItemCount(components) });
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
