// Validação dos arquivos da vitrine das lojas (ícone, logo e banner) enviados no Manager.
// Reaproveita a leitura de assinatura da mídia das categorias: o tipo vem do conteúdo, nunca do nome do arquivo.
// Com extensão: os testes rodam este arquivo direto no Node (strip-types), que não resolve import sem extensão.
import { sniff, type Sniffed } from './category-media.ts';

export const STORE_MEDIA_PREFIX = '/midia/lojas/';
/** No bucket, os arquivos das lojas ficam sob "lojas/" (o das categorias fica na raiz). */
export const STORE_BUCKET_DIR = 'lojas/';
export const STORE_LIMITS = {
  icon: { maxBytes: 300 * 1024, types: ['image/png', 'image/webp', 'image/svg+xml'], label: 'O ícone' },
  logo: { maxBytes: 300 * 1024, types: ['image/png', 'image/webp', 'image/svg+xml'], label: 'O logo' },
  banner: { maxBytes: 500 * 1024, types: ['image/jpeg', 'image/webp'], label: 'O banner' },
} as const;
export const ICON_MIN_SIDE = 256;
export const LOGO_MIN_WIDTH = 240;
export const BANNER_MIN_WIDTH = 1000;
export type StoreKind = keyof typeof STORE_LIMITS;
export const STORE_KINDS: StoreKind[] = ['icon', 'logo', 'banner'];

/** Devolve o arquivo reconhecido ou a mensagem de erro para mostrar ao editor. */
export function checkStoreMedia(kind: StoreKind, bytes: Uint8Array): { ok: true; file: Sniffed } | { ok: false; error: string } {
  const rule = STORE_LIMITS[kind];
  if (bytes.length > rule.maxBytes) return { ok: false, error: `${rule.label} deve ter no máximo ${rule.maxBytes / 1024} KB.` };
  const file = sniff(bytes);
  if (!file || !(rule.types as readonly string[]).includes(file.type)) {
    return { ok: false, error: kind === 'banner' ? 'Use um banner JPG ou WebP válido.' : `${rule.label} deve ser PNG, WebP ou SVG válido.` };
  }
  if (kind === 'icon') {
    if (Math.min(file.width, file.height) < ICON_MIN_SIDE) return { ok: false, error: `O ícone deve ter pelo menos ${ICON_MIN_SIDE} px de lado.` };
    if (Math.abs(file.width - file.height) / Math.max(file.width, file.height) > 0.1) return { ok: false, error: 'O ícone deve ser quadrado.' };
  } else if (kind === 'logo') {
    if (file.width < LOGO_MIN_WIDTH) return { ok: false, error: `O logo deve ter pelo menos ${LOGO_MIN_WIDTH} px de largura.` };
  } else if (file.width < BANNER_MIN_WIDTH) {
    return { ok: false, error: `O banner deve ter pelo menos ${BANNER_MIN_WIDTH} px de largura (ideal: 1200×400).` };
  } else if (file.width / file.height < 2) {
    return { ok: false, error: 'O banner deve ser horizontal (proporção de pelo menos 2:1, ideal 3:1).' };
  }
  return { ok: true, file };
}

/** Chave no R2: o hash do conteúdo entra no nome, então a URL muda quando a imagem muda e pode ser cacheada para sempre. */
export async function storeMediaKey(slug: string, kind: StoreKind, bytes: Uint8Array, ext: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hash = Array.from(digest.slice(0, 5), (v) => v.toString(16).padStart(2, '0')).join('');
  return `${STORE_BUCKET_DIR}${slug}-${kind}-${hash}.${ext}`;
}

/** URL pública a partir da chave do bucket, e o caminho inverso (só para arquivos que o Manager enviou). */
export const storeMediaUrl = (key: string) => STORE_MEDIA_PREFIX + key.slice(STORE_BUCKET_DIR.length);
export const storeKeyFromUrl = (url: string | null | undefined) =>
  url && url.startsWith(STORE_MEDIA_PREFIX) ? STORE_BUCKET_DIR + url.slice(STORE_MEDIA_PREFIX.length) : null;

/** Nome seguro para o arquivo no R2 (só letras, números e hífen). Não é o slug do link da loja no site. */
export const fileSlug = (name: string) =>
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim().replace(/\s+/g, '-') || 'loja';

const HEX = /^#[0-9a-fA-F]{6}$/;
export const MAX_FEATURED = 6;
export type StoreIdentity = { color: string | null; tagline: string | null; about: string | null; categoryId: number | null; featuredRank: number | null };
export function parseStoreIdentity(form: FormData): { ok: true; value: StoreIdentity } | { ok: false; error: string } {
  const color = String(form.get('color') || '').trim();
  const tagline = String(form.get('tagline') || '').trim();
  const about = String(form.get('about') || '').replace(/\r\n/g, '\n').trim();
  const category = String(form.get('category_id') || '').trim();
  const featured = String(form.get('featured_rank') || '').trim();
  if (color && !HEX.test(color)) return { ok: false, error: 'Cor inválida. Use o formato #RRGGBB.' };
  if (tagline.length > 80) return { ok: false, error: 'A frase de destaque deve ter até 80 caracteres.' };
  if (about.length > 1500) return { ok: false, error: 'O texto "Sobre a loja" deve ter até 1.500 caracteres.' };
  if (category && !/^\d+$/.test(category)) return { ok: false, error: 'Categoria inválida.' };
  if (featured && !(/^\d+$/.test(featured) && Number(featured) >= 1 && Number(featured) <= MAX_FEATURED)) return { ok: false, error: `O destaque deve ser uma posição de 1 a ${MAX_FEATURED}.` };
  return { ok: true, value: { color: color ? color.toUpperCase() : null, tagline: tagline || null, about: about || null, categoryId: category ? Number(category) : null, featuredRank: featured ? Number(featured) : null } };
}

/** Domínio comparável entre o cadastro das Spiders (Manager) e o do catálogo do site: minúsculas, sem "www." e sem barra. */
export const sameDomain = (a: string, b: string) => {
  const clean = (d: string) => d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  return clean(a) !== '' && clean(a) === clean(b);
};
