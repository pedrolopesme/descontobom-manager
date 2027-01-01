// Validação dos arquivos de identidade das categorias (ícone e capa) enviados no Manager.
// O tipo vem do conteúdo (assinatura do arquivo), nunca do nome ou do Content-Type informado pelo navegador.
export const MEDIA_PREFIX = '/midia/categorias/';
export const LIMITS = {
  icon: { maxBytes: 300 * 1024, minSide: 256, types: ['image/png', 'image/webp', 'image/svg+xml'] },
  cover: { maxBytes: 500 * 1024, minWidth: 1000, types: ['image/jpeg', 'image/webp'] },
} as const;
export type Kind = keyof typeof LIMITS;
export type Sniffed = { type: string; ext: string; width: number; height: number };

const text = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le24 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);

function jpegSize(b: Uint8Array): [number, number] | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return [u16(b, i + 7), u16(b, i + 5)];
    i += 2 + u16(b, i + 2);
  }
  return null;
}

function webpSize(b: Uint8Array): [number, number] | null {
  const kind = text(b, 12, 16);
  if (kind === 'VP8X' && b.length >= 30) return [le24(b, 24) + 1, le24(b, 27) + 1];
  if (kind === 'VP8L' && b.length >= 25 && b[20] === 0x2f) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  if (kind === 'VP8 ' && b.length >= 30) return [(b[26] | (b[27] << 8)) & 0x3fff, (b[28] | (b[29] << 8)) & 0x3fff];
  return null;
}

// SVG vira <img>, então script não roda; mesmo assim recusamos o que pode executar ou buscar algo de fora.
const UNSAFE_SVG = /<script|<foreignObject|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:|(?:href|src)\s*=\s*["']?\s*(?:https?:)?\/\//i;
function svgSize(source: string): [number, number] | null {
  const root = source.match(/<svg\b[^>]*>/i)?.[0];
  if (!root || UNSAFE_SVG.test(source)) return null;
  const view = root.match(/viewBox\s*=\s*["']\s*[-\d.]+[ ,]+[-\d.]+[ ,]+([\d.]+)[ ,]+([\d.]+)/i);
  const w = Number(root.match(/\swidth\s*=\s*["']?([\d.]+)/i)?.[1]);
  const h = Number(root.match(/\sheight\s*=\s*["']?([\d.]+)/i)?.[1]);
  if (view) return [Number(view[1]), Number(view[2])];
  return w > 0 && h > 0 ? [w, h] : null;
}

/**
 * O arquivo tem canal alfa? Lido do cabeçalho, sem decodificar pixel: JPEG nunca tem; PNG diz no
 * tipo de cor do IHDR (4 cinza+alfa, 6 RGBA) ou num bloco tRNS; WebP tem a bandeira de alfa no
 * VP8X e no VP8L (VP8, o antigo com perdas, não guarda transparência).
 *
 * É "tem canal", não "tem pixel transparente": basta para separar a ilustração recortada da foto.
 */
export function hasAlphaChannel(bytes: Uint8Array): boolean {
  const file = sniff(bytes);
  if (!file) return false;
  if (file.type === 'image/png') {
    const colorType = bytes[25];
    if (colorType === 4 || colorType === 6) return true;
    // Paleta ou cor-chave: a transparência mora num bloco tRNS, depois do IHDR.
    for (let i = 8; i + 8 <= bytes.length; ) {
      const length = u32(bytes, i);
      const name = text(bytes, i + 4, i + 8);
      if (name === 'tRNS') return true;
      if (name === 'IDAT' || name === 'IEND') return false;
      i += 12 + length;
    }
    return false;
  }
  if (file.type === 'image/webp') {
    const kind = text(bytes, 12, 16);
    if (kind === 'VP8X') return (bytes[20] & 0x10) !== 0;
    if (kind === 'VP8L') return ((bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)) >>> 28 & 1) === 1;
    return false;
  }
  // SVG desenha o que quiser sobre o fundo: vale como arte recortada.
  return file.type === 'image/svg+xml';
}

export function sniff(bytes: Uint8Array): Sniffed | null {
  if (bytes.length > 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) {
    return { type: 'image/png', ext: 'png', width: u32(bytes, 16), height: u32(bytes, 20) };
  }
  if (bytes.length > 12 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const size = jpegSize(bytes);
    return size && { type: 'image/jpeg', ext: 'jpg', width: size[0], height: size[1] };
  }
  if (bytes.length > 30 && text(bytes, 0, 4) === 'RIFF' && text(bytes, 8, 12) === 'WEBP') {
    const size = webpSize(bytes);
    return size && { type: 'image/webp', ext: 'webp', width: size[0], height: size[1] };
  }
  const head = new TextDecoder().decode(bytes.slice(0, 2048)).trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && /<svg\b/i.test(head))) {
    const size = svgSize(new TextDecoder().decode(bytes));
    return size && { type: 'image/svg+xml', ext: 'svg', width: size[0], height: size[1] };
  }
  return null;
}

/** Devolve o arquivo reconhecido ou a mensagem de erro para mostrar ao editor. */
export function checkMedia(kind: Kind, bytes: Uint8Array): { ok: true; file: Sniffed } | { ok: false; error: string } {
  const rule = LIMITS[kind];
  const label = kind === 'icon' ? 'O ícone' : 'A capa';
  if (bytes.length > rule.maxBytes) return { ok: false, error: `${label} deve ter no máximo ${rule.maxBytes / 1024} KB.` };
  const file = sniff(bytes);
  if (!file || !(rule.types as readonly string[]).includes(file.type)) {
    return { ok: false, error: kind === 'icon' ? 'Use um ícone PNG, WebP ou SVG válido.' : 'Use uma capa JPG ou WebP válida.' };
  }
  if (kind === 'icon') {
    if (Math.min(file.width, file.height) < LIMITS.icon.minSide) return { ok: false, error: `O ícone deve ter pelo menos ${LIMITS.icon.minSide} px de lado.` };
    if (Math.abs(file.width - file.height) / Math.max(file.width, file.height) > 0.1) return { ok: false, error: 'O ícone deve ser quadrado.' };
  } else if (file.width < LIMITS.cover.minWidth) {
    return { ok: false, error: `A capa deve ter pelo menos ${LIMITS.cover.minWidth} px de largura (ideal: 1200×540).` };
  }
  return { ok: true, file };
}

/** Nome do arquivo no R2: leva o hash do conteúdo, então a URL muda quando a imagem muda e pode ser cacheada para sempre. */
export async function mediaKey(slug: string, kind: Kind, bytes: Uint8Array, ext: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hash = Array.from(digest.slice(0, 5), (v) => v.toString(16).padStart(2, '0')).join('');
  return `${slug}-${kind}-${hash}.${ext}`;
}

export const keyFromUrl = (url: string | null | undefined) => (url && url.startsWith(MEDIA_PREFIX) ? url.slice(MEDIA_PREFIX.length) : null);

const HEX = /^#[0-9a-fA-F]{6}$/;
export function parseIdentity(form: FormData): { ok: true; color: string | null; emoji: string | null; tagline: string | null } | { ok: false; error: string } {
  const color = String(form.get('color') || '').trim();
  const emoji = String(form.get('emoji') || '').trim();
  const tagline = String(form.get('tagline') || '').trim();
  if (color && !HEX.test(color)) return { ok: false, error: 'Cor inválida. Use o formato #RRGGBB.' };
  if ([...emoji].length > 2 || emoji.length > 8) return { ok: false, error: 'O selo deve ter só um emoji ou até duas letras.' };
  if (tagline.length > 80) return { ok: false, error: 'A frase de destaque deve ter até 80 caracteres.' };
  return { ok: true, color: color ? color.toUpperCase() : null, emoji: emoji || null, tagline: tagline || null };
}
