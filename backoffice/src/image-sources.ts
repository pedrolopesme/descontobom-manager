// Origem da imagem das publicações, por loja: três métodos que podem ser ligados/desligados e ordenados.
// O aplicativo tenta cada método habilitado na ordem; o primeiro que entregar uma imagem define a foto da oferta.
export const IMAGE_SOURCES = ['api', 'opengraph', 'screenshot'] as const;
export type ImageSource = typeof IMAGE_SOURCES[number];
export type ImageSourceSetting = { source: ImageSource; enabled: boolean };

const INFO: Record<ImageSource, { label: string; hint: string }> = {
  api: { label: 'API da loja', hint: 'Imagem devolvida pela integração com a loja, quando ela existir (ex.: Shopee e AliExpress). Sem integração, o método é pulado.' },
  opengraph: { label: 'OpenGraph', hint: 'Imagem de pré-visualização da página (og:image, JSON-LD) lida no HTML.' },
  screenshot: { label: 'Print da tela', hint: 'Print da primeira posição da página, tirado pelo app Android. Exige o serviço de acessibilidade ligado.' },
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const isSource = (v: unknown): v is ImageSource => (IMAGE_SOURCES as readonly string[]).includes(String(v));

/** Padrão: os três métodos ligados, na ordem API → OpenGraph → Print. */
export const defaultImageSources = (): ImageSourceSetting[] => IMAGE_SOURCES.map(source => ({ source, enabled: true }));

/** Junta o que está salvo com o padrão: respeita a ordem salva e acrescenta ao fim qualquer método que faltar. */
export function normalizeImageSources(rows: { source: string; position: number; enabled: number }[]): ImageSourceSetting[] {
  const saved = rows.filter(r => isSource(r.source)).sort((a, b) => a.position - b.position).map(r => ({ source: r.source as ImageSource, enabled: r.enabled === 1 }));
  const known = new Set(saved.map(s => s.source));
  return [...saved, ...defaultImageSources().filter(d => !known.has(d.source))];
}

export async function loadImageSources(db: D1Database, domain: string): Promise<ImageSourceSetting[]> {
  const rows = (await db.prepare('SELECT source,position,enabled FROM store_image_sources WHERE domain=? ORDER BY position').bind(domain).all<{ source: string; position: number; enabled: number }>()).results;
  return normalizeImageSources(rows);
}

/** Só os habilitados, na ordem de tentativa (é o que o aplicativo recebe). */
export const enabledOrder = (list: ImageSourceSetting[]): ImageSource[] => list.filter(s => s.enabled).map(s => s.source);

/** Lê o formulário: `imageOrder` (todos os métodos, na ordem da tela) e `imageEnabled` (os marcados). */
export function parseImageSources(form: FormData): ImageSourceSetting[] | string {
  const order = form.getAll('imageOrder').map(String);
  if (order.length !== IMAGE_SOURCES.length || new Set(order).size !== order.length || !order.every(isSource)) return 'Ordem da imagem inválida.';
  const enabled = new Set(form.getAll('imageEnabled').map(String));
  if ([...enabled].some(v => !isSource(v))) return 'Método de imagem inválido.';
  const list = order.map(source => ({ source: source as ImageSource, enabled: enabled.has(source) }));
  if (!list.some(s => s.enabled)) return 'Habilite ao menos uma origem para a imagem.';
  return list;
}

export function saveImageSourcesStatements(db: D1Database, domain: string, list: ImageSourceSetting[]): D1PreparedStatement[] {
  return list.map((s, i) => db.prepare('INSERT INTO store_image_sources(domain,source,position,enabled) VALUES(?,?,?,?) ON CONFLICT(domain,source) DO UPDATE SET position=excluded.position,enabled=excluded.enabled').bind(domain, s.source, i, s.enabled ? 1 : 0));
}

/** Bloco do formulário da loja: linhas com liga/desliga e setas para reordenar (script em /ui.js). */
export function imageSourcesPanel(list: ImageSourceSetting[]): string {
  const rows = list.map((s, i) => `<li class="img-src" data-src="${s.source}"><input type="hidden" name="imageOrder" value="${s.source}"><span class="img-pos">${i + 1}</span><label class="img-main"><input type="checkbox" name="imageEnabled" value="${s.source}" ${s.enabled ? 'checked' : ''}><span><strong>${esc(INFO[s.source].label)}</strong><small>${esc(INFO[s.source].hint)}</small></span></label><span class="img-move"><button type="button" data-move="up" title="Subir" aria-label="Subir">↑</button><button type="button" data-move="down" title="Descer" aria-label="Descer">↓</button></span></li>`).join('');
  return `<fieldset class="img-sources"><legend>Origem da imagem</legend><p class="img-intro">O app tenta as origens ligadas de cima para baixo; a primeira que entregar uma imagem define a foto da publicação.</p><ol data-sortable>${rows}</ol></fieldset>`;
}

export const imageSourcesCss = `.img-sources{border:1px solid #dcd6e3;border-radius:10px;padding:14px 16px;margin:22px 0}.img-sources legend{font-weight:650;font-size:13px;padding:0 6px}.img-intro{margin:0 0 10px;color:#817a8b;font-size:13px}.img-sources ol{list-style:none;margin:0;padding:0;display:grid;gap:8px}.img-src{display:flex;align-items:center;gap:12px;border:1px solid #e9e5ef;border-radius:8px;padding:10px 12px;background:#fff}.img-pos{width:24px;height:24px;border-radius:50%;background:#efe8fd;color:#6f31d7;font-weight:700;font-size:12px;display:inline-flex;align-items:center;justify-content:center;flex:none}.img-main{display:flex!important;align-items:flex-start;gap:10px;margin:0!important;flex:1;cursor:pointer}.img-main input{width:auto!important;margin:3px 0 0!important}.img-main small{margin-top:2px!important}.img-move{display:flex;gap:4px}.img-move button{width:32px;height:32px;padding:0;border:1px solid #dcd6e3;border-radius:8px;background:#fff;color:#4a3d6b;cursor:pointer;font-size:15px}.img-move button:hover:not(:disabled){background:#f4efff}.img-move button:disabled{opacity:.35;cursor:default}.img-src:has(input[type=checkbox]:not(:checked)) .img-main strong,.img-src:has(input[type=checkbox]:not(:checked)) .img-main small{opacity:.5}`;
