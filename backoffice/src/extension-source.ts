// Fonte "Extensão Navegador": o usuário navega em um e-commerce e envia o produto da aba atual para o Manager, pela
// extensão de Chrome (chrome-extension/) ou de Firefox (firefox-extension/) — mesmo backend pras duas, uma só chave
// de instalação por navegador/pessoa. A extensão captura o HTML visível, um print da aba e os itens relevantes do
// OpenGraph e envia para /api/extension/capture
// autenticada por uma chave UUID por instalação (tabela extensions, igual ao padrão das Spiders). O link entra em uma fila
// própria (discount_queue), processada pelo próprio Worker (offer-pipeline.ts, cron por minuto): classificação por IA,
// descrição/SEO e publicação — sem depender de uma Spider conectada. Exceção: Mercado Livre, cujo link de afiliado só
// é gerado pelo componente "Compartilhar" da barra de afiliados, no navegador de verdade do usuário (a extensão já
// clica e lê o campo — ver extractMercadoLivreAffiliateLink em popup.js); quando ela consegue, o link já vem pronto
// (campo affiliateUrl) e o produto entra na fila própria normalmente, só usando esse link em vez de montar um
// (offer-pipeline.ts::processOne). Quando não consegue (não está logado como afiliado nesse navegador), cai pra
// fila do Telegram/Spider, como sempre foi.
import { encrypt, decrypt } from './crypto';
import { detectImageType } from './upload';
import { adminify } from './admin';
import qrcode from 'qrcode-generator';

interface Env { DB: D1Database; DISCOUNT_UPLOADS?: R2Bucket; SETTINGS_ENCRYPTION_KEY?: string }

const esc = (x: unknown) => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
// Mesmo padrão de spiders.ts::keyQr — QR code da chave em texto puro, pra ler com a câmera do celular (app nativo,
// não a extensão: getUserMedia não funciona dentro do contexto de extensão no Firefox for Android).
function keyQr(key: string) { const qr = qrcode(0, 'M'); qr.addData(key); qr.make(); return `<div class="key-qr" role="img" aria-label="QR Code da chave da extensão">${qr.createSvgTag({ cellSize: 5, margin: 20 })}</div>`; }
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Formato aceito pra chave da extensão (o segredo enviado em x-api-key, diferente do id interno da linha acima):
 * alfanumérico + hífen/underscore, 6 a 100 caracteres. Cobre os UUIDs já emitidos (hex + hífens) e também valores
 * escolhidos pelo admin — mais fáceis de digitar num celular do que colar um UUID de 36 caracteres. Comparação sem
 * diferenciar maiúsculas/minúsculas, igual já era (hash sempre em minúsculas). */
const keyPattern = /^[A-Za-z0-9_-]{6,100}$/;

/** Lê e valida a chave personalizada opcional de um formulário (campo "key"): null = campo vazio, gera uma
 * automaticamente; undefined = valor fora do formato aceito (keyPattern). */
function customKeyFrom(form: FormData): string | null | undefined {
  const raw = String(form.get('key') || '').trim();
  if (!raw) return null;
  return keyPattern.test(raw) ? raw : undefined;
}
const digest = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), b => b.toString(16).padStart(2, '0')).join('');
const CORS_HEADERS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, x-api-key', 'Access-Control-Max-Age': '86400' };
const response = (x: object, status = 200) => Response.json(x, { status, headers: { 'Cache-Control': 'no-store', ...CORS_HEADERS } });

const R2_PREFIX = 'extensoes/';
const MAX_HTML = 3_000_000;
const MAX_SCREENSHOT = 8_000_000; // print da página inteira (rola e cola); a extensão já reduz a imagem para caber aqui
const MAX_PRODUCT_IMAGE = 6_500_000; // imagem do produto buscada pela própria extensão (ver fetch-product-image no background.js)
/** Prefixo do chat_id usado para desviar Mercado Livre pra fila do Telegram/Spider (ver extensionCapture). */
const CHAT_PREFIX = '__ext__:';

/** Mesma checagem de domínio/apelidos do Mercado Livre em store-settings.ts; link de afiliado exige Spider conectada. */
function isMercadoLivre(host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, '');
  return h === 'mercadolivre.com.br' || h.endsWith('.mercadolivre.com.br') || h === 'mercadolivre.com' || h.endsWith('.mercadolivre.com') || h === 'mercadolibre.com' || h.endsWith('.mercadolibre.com') || h === 'meli.la' || h.endsWith('.meli.la');
}

/** Mesmas regras do envio manual: endereço público http(s), sem credenciais nem IP local. */
export function validCaptureUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 2048 || /[\s<>"']/.test(value)) return false;
  try {
    const u = new URL(value); const h = u.hostname.toLowerCase();
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && h.includes('.') &&
      !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/i.test(h) && !/^172\.(1[6-9]|2\d|3[01])\./.test(h);
  } catch { return false; }
}

export type CaptureBody = { url: string; title: string; html: string; screenshot: string | null; opengraph: Record<string, string>; productImage: string | null; affiliateUrl: string | null };

/** Valida e normaliza o corpo enviado pela extensão; retorna null para qualquer formato fora do esperado. */
export function parseCaptureBody(data: unknown): CaptureBody | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const url = 'url' in data ? data.url : undefined;
  if (!validCaptureUrl(url)) return null;
  const title = 'title' in data ? data.title : undefined;
  if (title !== undefined && (typeof title !== 'string' || title.length > 300)) return null;
  const html = 'html' in data ? data.html : undefined;
  if (html !== undefined && (typeof html !== 'string' || html.length > MAX_HTML)) return null;
  const screenshot = 'screenshot' in data ? data.screenshot : undefined;
  if (screenshot != null && (typeof screenshot !== 'string' || screenshot.length > MAX_SCREENSHOT)) return null;
  const productImage = 'productImage' in data ? data.productImage : undefined;
  if (productImage != null && (typeof productImage !== 'string' || productImage.length > MAX_PRODUCT_IMAGE)) return null;
  // Mercado Livre: o link de afiliado só é gerado pelo componente "Compartilhar" da barra de afiliados, no navegador
  // de verdade do usuário (a extensão já clica e lê o campo — ver extractMercadoLivreAffiliateLink em popup.js); o
  // Worker não tem como montar isso por código/API. Vem pronto, só valida o formato de URL aqui — extensionCapture
  // só aceita de fato quando o host da página é o próprio Mercado Livre (ver isMercadoLivre), senão ignora.
  const affiliateUrl = 'affiliateUrl' in data ? data.affiliateUrl : undefined;
  if (affiliateUrl != null && !validCaptureUrl(affiliateUrl)) return null;
  const opengraph: Record<string, string> = {};
  const rawOpengraph = 'opengraph' in data ? data.opengraph : undefined;
  if (rawOpengraph != null) {
    if (typeof rawOpengraph !== 'object' || Array.isArray(rawOpengraph)) return null;
    const entries = Object.entries(rawOpengraph);
    if (entries.length > 20) return null;
    for (const [key, value] of entries) {
      if (!key || key.length > 60 || !/^[a-zA-Z0-9:_-]+$/.test(key)) return null;
      if (typeof value !== 'string' || value.length > 2000) return null;
      opengraph[key] = value;
    }
  }
  return {
    url, title: typeof title === 'string' ? title.trim() : '', html: typeof html === 'string' ? html : '',
    screenshot: typeof screenshot === 'string' ? screenshot : null, productImage: typeof productImage === 'string' ? productImage : null,
    affiliateUrl: typeof affiliateUrl === 'string' ? affiliateUrl : null, opengraph,
  };
}

export function pngBytesFromDataUrl(value: string): Uint8Array | null {
  const match = /^data:image\/png;base64,([a-zA-Z0-9+/=]+)$/.exec(value.trim());
  if (!match) return null;
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(match[1]), c => c.charCodeAt(0)); } catch { return null; }
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || bytes.length > 6 * 1024 * 1024 || !signature.every((v, i) => bytes[i] === v)) return null;
  return bytes;
}

/** Decodifica qualquer "data:image/...;base64,..." (png/jpeg/webp/gif); o formato real é conferido depois pela
 * assinatura de bytes (detectImageType), não pelo que o data URL diz que é. */
export function imageBytesFromDataUrl(value: string, maxBytes: number): Uint8Array | null {
  const match = /^data:image\/[a-zA-Z0-9.+-]+;base64,([a-zA-Z0-9+/=]+)$/.exec(value.trim());
  if (!match) return null;
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(match[1]), c => c.charCodeAt(0)); } catch { return null; }
  return bytes.length > 0 && bytes.length <= maxBytes ? bytes : null;
}

async function authExtension(req: Request, env: Env) {
  const key = req.headers.get('x-api-key') || ''; if (!keyPattern.test(key)) return null;
  return env.DB.prepare('SELECT id,enabled FROM extensions WHERE key_hash=?').bind(await digest(key.toLowerCase())).first<{ id: string; enabled: number }>();
}

/** POST /api/extension/capture — recebe o produto que o usuário está vendo e o coloca na fila de processamento. */
export async function extensionCapture(req: Request, env: Env): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== 'POST') return response({ error: 'Método não permitido' }, 405);
  const size = Number(req.headers.get('Content-Length') || 0); if (size > 20 * 1024 * 1024) return response({ error: 'Envio muito grande' }, 413);
  const ext = await authExtension(req, env);
  if (!ext) return response({ error: 'Chave inválida' }, 401);
  if (!ext.enabled) return response({ error: 'Extensão desativada' }, 403);
  let raw: string; try { raw = await req.text(); } catch { return response({ error: 'Dados inválidos' }, 400); }
  if (raw.length > 20 * 1024 * 1024) return response({ error: 'Envio muito grande' }, 413);
  let data: unknown; try { data = JSON.parse(raw); } catch { return response({ error: 'JSON inválido' }, 400); }
  const body = parseCaptureBody(data); if (!body) return response({ error: 'Dados inválidos' }, 400);
  const now = new Date().toISOString();
  let host = ''; try { host = new URL(body.url).hostname; } catch { /* validCaptureUrl já garantiu uma URL válida */ }
  // Só confia no link de afiliado quando a própria página é do Mercado Livre — mesmo que o corpo da requisição
  // alegue um affiliateUrl pra outra loja, ignora (só o Mercado Livre monta esse campo, ver captureFn/popup.js).
  const affiliateUrl = isMercadoLivre(host) ? body.affiliateUrl : null;
  if (isMercadoLivre(host) && !affiliateUrl) {
    // Sem o link de afiliado (a extensão não achou a barra de afiliados: não está logado como afiliado nesse
    // navegador), só a Spider consegue gerar (sessão logada + automação do navegador); ela recrawleia a página
    // sozinha, então não precisa do print/HTML capturados aqui.
    const messageId = Date.now() * 1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 1000);
    const insert = await env.DB.prepare("INSERT OR IGNORE INTO telegram_source_queue(chat_id,message_id,url,created_at,status) VALUES(?,?,?,?,'pending')").bind(CHAT_PREFIX + ext.id, messageId, body.url, now).run();
    await env.DB.prepare('UPDATE extensions SET last_seen=? WHERE id=?').bind(now, ext.id).run();
    return response({ ok: true, status: insert.meta.changes ? 'queued' : 'duplicate' });
  }
  let screenshotKey: string | null = null, htmlKey: string | null = null, imageKey: string | null = null;
  if (body.screenshot) {
    const bytes = pngBytesFromDataUrl(body.screenshot);
    if (!bytes) return response({ error: 'Print inválido; envie um PNG em base64.' }, 400);
    if (env.DISCOUNT_UPLOADS) { screenshotKey = `${R2_PREFIX}${ext.id}/${crypto.randomUUID()}.png`; await env.DISCOUNT_UPLOADS.put(screenshotKey, bytes, { httpMetadata: { contentType: 'image/png' } }); }
  }
  if (body.html) {
    if (env.DISCOUNT_UPLOADS) { htmlKey = `${R2_PREFIX}${ext.id}/${crypto.randomUUID()}.html`; await env.DISCOUNT_UPLOADS.put(htmlKey, new TextEncoder().encode(body.html), { httpMetadata: { contentType: 'text/plain; charset=utf-8' } }); }
  }
  if (body.productImage) {
    // Buscada pela própria extensão no navegador do usuário (bypassa CDNs com antibot); se vier malformada ou num
    // formato não reconhecido, só segue sem ela (não é crítica: offer-pipeline.ts ainda tenta a URL do og:image).
    const bytes = imageBytesFromDataUrl(body.productImage, MAX_PRODUCT_IMAGE);
    const detected = bytes && detectImageType(bytes);
    if (bytes && detected && env.DISCOUNT_UPLOADS) {
      imageKey = `${R2_PREFIX}${ext.id}/${crypto.randomUUID()}.${detected.ext}`;
      await env.DISCOUNT_UPLOADS.put(imageKey, bytes, { httpMetadata: { contentType: detected.type } });
    }
  }
  const insert = await env.DB.prepare("INSERT OR IGNORE INTO discount_queue(extension_id,url,opengraph,html_key,screenshot_key,image_key,page_title,affiliate_url,created_at,status) VALUES(?,?,?,?,?,?,?,?,?,'pending')")
    .bind(ext.id, body.url, JSON.stringify(body.opengraph), htmlKey, screenshotKey, imageKey, body.title || null, affiliateUrl, now).run();
  await env.DB.prepare('UPDATE extensions SET last_seen=? WHERE id=?').bind(now, ext.id).run();
  if (!insert.meta.changes) {
    const existing = await env.DB.prepare("SELECT id FROM discount_queue WHERE url=? AND status IN ('pending','leased') ORDER BY id DESC LIMIT 1").bind(body.url).first<{id:number}>();
    return response({ ok: true, status: 'duplicate', id: existing?.id ?? null });
  }
  return response({ ok: true, status: 'queued', id: insert.meta.last_row_id });
}

/** GET /api/extension/submissions — últimos envios desta extensão, para a lista rápida no popup. */
export async function extensionSubmissions(req: Request, env: Env): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== 'GET') return response({ error: 'Método não permitido' }, 405);
  const key = req.headers.get('x-api-key') || ''; if (!keyPattern.test(key)) return response({ error: 'Chave inválida' }, 401);
  const ext = await env.DB.prepare('SELECT id FROM extensions WHERE key_hash=?').bind(await digest(key.toLowerCase())).first<{ id: string }>();
  if (!ext) return response({ error: 'Chave inválida' }, 401);
  const rows = await env.DB.prepare(
    "SELECT id AS id,url AS url,status AS status,created_at AS created_at,page_title AS page_title,site_url AS site_url FROM discount_queue WHERE extension_id=? " +
    "UNION ALL " +
    "SELECT q.id AS id,q.url AS url,q.status AS status,q.created_at AS created_at,NULL AS page_title,n.site_url AS site_url FROM telegram_source_queue q LEFT JOIN telegram_source_notices n ON n.queue_id=q.id WHERE q.chat_id=? " +
    "ORDER BY created_at DESC LIMIT 20",
  ).bind(ext.id, CHAT_PREFIX + ext.id).all<{ id: number; url: string; status: string; created_at: string; page_title: string | null; site_url: string | null }>();
  return response({ items: rows.results.map(r => ({ id: r.id, url: r.url, title: r.page_title, status: r.status, created_at: r.created_at, site_url: r.site_url || null })) });
}

/** Remove, periodicamente, as capturas de itens já concluídos (sucesso ou falha) há mais de 30 dias. */
export async function cleanExtensionCaptures(env: Env): Promise<void> {
  const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const rows = await env.DB.prepare("SELECT id,html_key,screenshot_key FROM discount_queue WHERE status IN ('done','failed') AND completed_at IS NOT NULL AND completed_at<? LIMIT 500")
    .bind(cutoff).all<{ id: number; html_key: string | null; screenshot_key: string | null }>();
  if (!rows.results.length) return;
  if (env.DISCOUNT_UPLOADS) {
    const bucket = env.DISCOUNT_UPLOADS;
    const keys = rows.results.flatMap(r => [r.html_key, r.screenshot_key]).filter((k): k is string => !!k);
    await Promise.all(keys.map(k => bucket.delete(k).catch(e => console.error('Falha ao apagar captura da extensão', k, e))));
  }
  await env.DB.batch(rows.results.map(r => env.DB.prepare('DELETE FROM discount_queue WHERE id=?').bind(r.id)));
}

const wrap = (title: string, body: string, style = '') => adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Manager</title><style>${STYLE}${style}</style></head><body><header></header><main>${body}</main></body></html>`, 'sources');

const STYLE = `.ext-card{padding:24px;margin:20px 0}.ext-form{display:flex;gap:10px;align-items:end;margin:16px 0}.ext-form label{flex:1;font-size:13px;font-weight:650}.ext-form input{display:block;margin-top:6px;width:100%;padding:11px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}.ext-row{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:14px 0;border-top:1px solid #eee;flex-wrap:wrap}.ext-row strong{display:block}.ext-row .status{color:#756d80;font-size:12px}.ext-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.key{display:block;padding:15px;background:#f2eafa;overflow-wrap:anywhere;font:16px monospace;user-select:all}.key-qr{display:inline-flex;margin-top:12px;padding:8px;border:1px solid #e9e5ef;border-radius:10px;background:white;max-width:100%}.key-qr svg{display:block;width:220px;height:220px;max-width:100%}.queue-item{border:1px solid #e9e5ef;border-radius:12px;padding:16px;margin-top:12px}.queue-top{display:flex;justify-content:space-between;align-items:center;gap:10px}.queue-top time{color:#756d80;font-size:12px}.queue-status{display:inline-flex;border-radius:99px;padding:4px 10px;background:#f2eff8;color:#62449c;font-size:12px;font-weight:700}.queue-pending{background:#fff3df;color:#8b5905}.queue-leased{background:#e9f1ff;color:#275da8}.queue-done{background:#e7f6ee;color:#187044}.queue-failed{background:#fff0f1;color:#a32134}.queue-content{display:flex;align-items:center;gap:12px;margin-top:14px;min-width:0}.queue-icon{display:grid;place-items:center;flex:none;width:38px;height:38px;border-radius:10px;background:#f3edfc;color:#7131d8;font-size:20px}.queue-link{display:grid;gap:3px;min-width:0;flex:1}.queue-link span{font-size:12px;color:#756d80;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.queue-open{font-size:13px;font-weight:700;white-space:nowrap}.queue-error{color:#a32134;font-size:13px}.queue-empty{padding:22px;border:1px dashed #ddd6e8;border-radius:10px;color:#756d80}.ext-thumb{display:block;max-width:160px;max-height:110px;border-radius:8px;border:1px solid #e9e5ef;margin-top:10px}.ext-thumb[hidden]{display:none}.ext-thumb-toggle{display:inline-flex;align-items:center;gap:6px;margin-top:10px;padding:6px 12px;border:1px solid #dcd6e3;border-radius:99px;background:#fff;font:inherit;font-size:12px;font-weight:650;color:#7131d8;cursor:pointer}.ext-thumb-toggle:hover{background:#f6f5f9}@media(max-width:700px){.ext-form{flex-direction:column;align-items:stretch}}`;

const statusLabels: Record<string, string> = { pending: 'Aguardando', leased: 'Em processamento', done: 'Publicado', failed: 'Falhou' };

function queueCard(rows: { id: number; url: string; status: string; error: string | null; created_at: string; name: string; opengraph: string; html_key: string | null; screenshot_key: string | null; page_title: string | null; source: string }[]) {
  const items = rows.map(r => {
    let host = 'Produto enviado', address = r.url, link = '';
    try { const u = new URL(r.url); host = u.hostname.replace(/^www\./, ''); address = u.hostname + u.pathname; link = r.url; } catch { /* mantém o texto sem link */ }
    let og: Record<string, string> = {}; try { og = JSON.parse(r.opengraph || '{}'); } catch { /* ignora OpenGraph inválido */ }
    const title = r.page_title || og['og:title'] || host;
    const date = new Date(r.created_at); const time = Number.isNaN(date.getTime()) ? 'Data indisponível' : new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(date);
    const thumb = r.screenshot_key ? `<button type="button" class="ext-thumb-toggle" data-thumb-src="/fontes/extensao-chrome/captura?id=${r.id}&amp;tipo=print" aria-expanded="false">🖼️ Ver imagem</button>` : '';
    const viaSpider = r.source === 'telegram' ? `<span>· Processado por uma Spider conectada (${host.includes('magalu') || host.includes('magazineluiza') ? 'CDN de imagens bloqueado por antibot' : 'link de afiliado do Mercado Livre'})</span>` : '';
    return `<article class="queue-item"><div class="queue-top"><span class="queue-status queue-${esc(r.status)}">${esc(statusLabels[r.status] || r.status)}</span><time datetime="${esc(r.created_at)}">${esc(time)} · Brasília</time></div><div class="queue-content"><div class="queue-icon" aria-hidden="true">🧩</div><div class="queue-link"><strong title="${esc(title)}">${esc(title)}</strong><span>${esc(r.name)} · ${esc(host)}</span><span title="${esc(r.url)}">${esc(address)}</span>${viaSpider}</div>${link ? `<a class="queue-open" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Abrir página ↗</a>` : ''}${r.html_key ? `<a class="queue-open" href="/fontes/extensao-chrome/captura?id=${r.id}&amp;tipo=html">Baixar HTML</a>` : ''}</div>${thumb}${r.error ? `<p class="queue-error">${esc(r.error)}</p>` : ''}${r.status === 'failed' && r.source === 'discount' ? `<form method="post" action="/fontes/extensao-chrome/retry"><input type="hidden" name="id" value="${r.id}"><button>Tentar novamente</button></form>` : ''}</article>`;
  }).join('');
  return `<section class="card ext-card"><h2>Produtos recebidos</h2><p class="sub">Até 100 envios recentes, do mais novo ao mais antigo. Processado automaticamente pelo Manager (sem precisar de Spider), exceto Mercado Livre e Magazine Luiza, que precisam de uma Spider conectada (link de afiliado e imagem do produto, respectivamente).</p>${items || '<div class="queue-empty">Nenhum produto recebido ainda.</div>'}</section>`;
}

/** Rotas de /fontes/extensao-chrome: cadastro/ativação das extensões (uuids) e a fila de produtos recebidos. */
export async function extensionSourcePage(request: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url), path = url.pathname, back = '/fontes/extensao-chrome';

  if (path === back + '/captura') {
    if (request.method !== 'GET') return new Response('Método não permitido', { status: 405, headers });
    const id = Number(url.searchParams.get('id')); const tipo = url.searchParams.get('tipo');
    if (!Number.isSafeInteger(id) || !['html', 'print'].includes(tipo || '')) return new Response('Dados inválidos', { status: 400, headers });
    const row = await env.DB.prepare('SELECT html_key,screenshot_key FROM discount_queue WHERE id=?').bind(id).first<{ html_key: string | null; screenshot_key: string | null }>();
    const key = tipo === 'html' ? row?.html_key : row?.screenshot_key;
    if (!row || !key || !env.DISCOUNT_UPLOADS) return new Response('Captura não encontrada', { status: 404, headers });
    const object = await env.DISCOUNT_UPLOADS.get(key); if (!object) return new Response('Captura não encontrada', { status: 404, headers });
    const type = tipo === 'html' ? 'text/plain; charset=utf-8' : 'image/png';
    const disposition = tipo === 'html' ? `attachment; filename="pagina-${id}.html"` : 'inline';
    return new Response(object.body, { headers: { ...headers, 'Content-Type': type, 'Content-Disposition': disposition, 'Cache-Control': 'private, no-store' } });
  }

  if (path === back + '/chave') {
    const id = request.method === 'GET' ? (url.searchParams.get('id') || '') : String((await request.clone().formData()).get('id') || '');
    if (!idPattern.test(id)) return new Response('Extensão inválida', { status: 400, headers });
    const row = await env.DB.prepare('SELECT e.name,e.key_hash,k.encrypted_key FROM extensions e LEFT JOIN extension_keys k ON k.extension_id=e.id WHERE e.id=?').bind(id).first<{ name: string; key_hash: string; encrypted_key: string | null }>();
    if (!row) return new Response(wrap('Extensão não encontrada', `<a href="${back}">← Voltar</a><h1>Extensão não encontrada</h1>`), { status: 404, headers });
    if (request.method === 'GET') {
      if (row.encrypted_key && env.SETTINGS_ENCRYPTION_KEY) {
        let key: string; try { key = await decrypt(row.encrypted_key, env.SETTINGS_ENCRYPTION_KEY); } catch { return new Response('Não foi possível acessar a chave', { status: 503, headers }); }
        return new Response(wrap('Chave da extensão', `<a href="${back}">← Voltar para Extensão Navegador</a><h1>Chave da extensão</h1><p>${esc(row.name)}</p><div class="card ext-card"><p class="key">${esc(key)}</p>${keyQr(key)}<p>Cole esta chave em Opções da extensão para conectá-la a este Manager, ou aponte a câmera do celular pro QR Code.</p></div><div class="card ext-card"><strong>Trocar chave</strong><p>A chave atual deixa de funcionar assim que a nova for salva.</p><form method="post" action="${back}/chave/trocar"><input type="hidden" name="id" value="${esc(id)}"><label>Nova chave (letras, números, hífen ou underscore, 6 a 100 caracteres)<input name="key" maxlength="100" placeholder="Deixe em branco para gerar automaticamente"></label><button>Trocar chave</button></form></div>`), { headers });
      }
      return new Response(wrap('Chave indisponível', `<a href="${back}">← Voltar</a><h1>Chave indisponível</h1><p>Esta extensão foi cadastrada sem criptografia de configurações disponível; recadastre-a.</p>`), { status: 404, headers });
    }
    return new Response('Não encontrado', { status: 404, headers });
  }

  if (path === back + '/chave/trocar') {
    if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
    if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
    if (!env.SETTINGS_ENCRYPTION_KEY) return new Response('Criptografia indisponível', { status: 503, headers });
    const form = await request.formData(), id = String(form.get('id') || '');
    if (!idPattern.test(id)) return new Response('Extensão inválida', { status: 400, headers });
    const existing = await env.DB.prepare('SELECT name FROM extensions WHERE id=?').bind(id).first<{ name: string }>();
    if (!existing) return new Response('Extensão não encontrada', { status: 404, headers });
    const customKey = customKeyFrom(form);
    if (customKey === undefined) return new Response('Chave inválida: use de 6 a 100 letras, números, hífen ou underscore.', { status: 400, headers });
    const key = customKey ?? crypto.randomUUID(), cipher = await encrypt(key, env.SETTINGS_ENCRYPTION_KEY);
    try {
      await env.DB.batch([
        env.DB.prepare('UPDATE extensions SET key_hash=? WHERE id=?').bind(await digest(key.toLowerCase()), id),
        env.DB.prepare('INSERT INTO extension_keys(extension_id,encrypted_key) VALUES(?,?) ON CONFLICT(extension_id) DO UPDATE SET encrypted_key=excluded.encrypted_key').bind(id, cipher),
      ]);
    } catch { return new Response('Essa chave já está em uso por outra extensão; escolha outra.', { status: 409, headers }); }
    return new Response(wrap('Chave trocada', `<a href="${back}">← Voltar para Extensão Navegador</a><h1>Chave trocada</h1><p>A nova chave de <strong>${esc(existing.name)}</strong> foi gerada.</p><div class="card ext-card"><strong>Chave da extensão</strong><p class="key">${esc(key)}</p>${keyQr(key)}<p>Cole esta chave em Opções da extensão instalada no navegador, ou aponte a câmera do celular pro QR Code — a chave antiga parou de funcionar.</p><a class="button" href="${back}">Concluir</a></div>`), { headers });
  }

  if (path === back + '/toggle') {
    if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
    if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
    const form = await request.formData(), id = String(form.get('id') || ''), enabled = String(form.get('enabled') || '');
    if (!idPattern.test(id) || !['0', '1'].includes(enabled)) return new Response('Dados inválidos', { status: 400, headers });
    const r = await env.DB.prepare('UPDATE extensions SET enabled=? WHERE id=?').bind(Number(enabled), id).run();
    if (!r.meta.changes) return new Response('Extensão não encontrada', { status: 404, headers });
    return new Response(null, { status: 303, headers: { Location: back, 'Cache-Control': 'no-store' } });
  }

  if (path === back + '/delete') {
    if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
    if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
    const form = await request.formData(), id = String(form.get('id') || '');
    if (!idPattern.test(id)) return new Response('Dados inválidos', { status: 400, headers });
    const row = await env.DB.prepare('SELECT enabled FROM extensions WHERE id=?').bind(id).first<{ enabled: number }>();
    if (!row) return new Response('Extensão não encontrada', { status: 404, headers });
    if (row.enabled) return new Response('Desative a extensão antes de excluí-la.', { status: 409, headers });
    await env.DB.batch([env.DB.prepare('DELETE FROM extension_keys WHERE extension_id=? AND EXISTS (SELECT 1 FROM extensions WHERE id=? AND enabled=0)').bind(id, id), env.DB.prepare('DELETE FROM extensions WHERE id=? AND enabled=0').bind(id)]);
    return new Response(null, { status: 303, headers: { Location: back, 'Cache-Control': 'no-store' } });
  }

  if (path === back + '/retry') {
    if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
    if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
    const id = Number((await request.formData()).get('id')); if (!Number.isSafeInteger(id) || id < 1) return new Response('Item inválido', { status: 400, headers });
    await env.DB.prepare("UPDATE discount_queue SET status='pending',error=NULL,completed_at=NULL WHERE id=? AND status='failed' AND NOT EXISTS (SELECT 1 FROM discount_queue q WHERE q.url=discount_queue.url AND q.status IN ('pending','leased'))").bind(id).run();
    return new Response(null, { status: 303, headers: { Location: back, 'Cache-Control': 'no-store' } });
  }

  if (path !== back) return new Response('Não encontrado', { status: 404, headers });

  if (request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
    const form = await request.formData(), name = String(form.get('name') || '').trim();
    if (!name || name.length > 100) return new Response('Informe um nome para a extensão.', { status: 400, headers });
    if (!env.SETTINGS_ENCRYPTION_KEY) return new Response('Criptografia indisponível', { status: 503, headers });
    const customKey = customKeyFrom(form);
    if (customKey === undefined) return new Response('Chave inválida: use de 6 a 100 letras, números, hífen ou underscore.', { status: 400, headers });
    const id = crypto.randomUUID(), key = customKey ?? crypto.randomUUID(), cipher = await encrypt(key, env.SETTINGS_ENCRYPTION_KEY);
    try {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO extensions(id,name,key_hash,enabled,created_at) VALUES(?,?,?,1,?)').bind(id, name, await digest(key.toLowerCase()), new Date().toISOString()),
        env.DB.prepare('INSERT INTO extension_keys(extension_id,encrypted_key) VALUES(?,?)').bind(id, cipher),
      ]);
    } catch { return new Response('Essa chave já está em uso por outra extensão; escolha outra.', { status: 409, headers }); }
    return new Response(wrap('Extensão cadastrada', `<a href="${back}">← Voltar para Extensão Navegador</a><h1>Extensão cadastrada</h1><p>A chave de <strong>${esc(name)}</strong> foi gerada.</p><div class="card ext-card"><strong>Chave da extensão</strong><p class="key">${esc(key)}</p>${keyQr(key)}<p>Cole esta chave em Opções da extensão instalada no navegador, ou aponte a câmera do celular pro QR Code. Você também pode consultá-la depois nesta área.</p><a class="button" href="${back}">Concluir</a></div>`), { headers });
  }

  if (request.method !== 'GET') return new Response('Método não permitido', { status: 405, headers });
  const [extensions, queue] = await Promise.all([
    env.DB.prepare('SELECT id,name,enabled,created_at,last_seen FROM extensions ORDER BY created_at DESC').all<{ id: string; name: string; enabled: number; created_at: string; last_seen: string | null }>(),
    env.DB.prepare("SELECT q.id AS id,q.url AS url,q.status AS status,q.error AS error,q.created_at AS created_at,q.extension_id AS extension_id,e.name AS name,q.opengraph AS opengraph,q.html_key AS html_key,q.screenshot_key AS screenshot_key,q.page_title AS page_title,'discount' AS source FROM discount_queue q LEFT JOIN extensions e ON e.id=q.extension_id UNION ALL SELECT q.id AS id,q.url AS url,q.status AS status,q.error AS error,q.created_at AS created_at,SUBSTR(q.chat_id,9) AS extension_id,e.name AS name,'{}' AS opengraph,NULL AS html_key,NULL AS screenshot_key,NULL AS page_title,'telegram' AS source FROM telegram_source_queue q LEFT JOIN extensions e ON e.id=SUBSTR(q.chat_id,9) WHERE q.chat_id LIKE '__ext__:%' ORDER BY created_at DESC LIMIT 100").all<{ id: number; url: string; status: string; error: string | null; created_at: string; extension_id: string; name: string | null; opengraph: string; html_key: string | null; screenshot_key: string | null; page_title: string | null; source: string }>(),
  ]);
  const rows = extensions.results.map(e => {
    const last = e.last_seen ? esc(e.last_seen.replace('T', ' ').slice(0, 16)) + ' UTC' : 'Nunca recebeu um envio';
    return `<div class="ext-row"><div><strong>${esc(e.name)}</strong><span class="status">${e.enabled ? 'Ativa' : 'Desativada'} · Cadastrada em ${esc(e.created_at.replace('T', ' ').slice(0, 16))} UTC · Último envio: ${last}</span></div><div class="ext-actions"><a class="button" href="${back}/chave?id=${encodeURIComponent(e.id)}">Ver chave</a><form method="post" action="${back}/toggle"><input type="hidden" name="id" value="${esc(e.id)}"><input type="hidden" name="enabled" value="${e.enabled ? '0' : '1'}"><button>${e.enabled ? 'Desativar' : 'Ativar'}</button></form>${!e.enabled ? `<form method="post" action="${back}/delete" onsubmit="return confirm('Excluir esta extensão? A chave deixará de funcionar.')"><input type="hidden" name="id" value="${esc(e.id)}"><button class="danger">Excluir</button></form>` : ''}</div></div>`;
  }).join('');
  const queueRows = queue.results.map(r => ({ ...r, name: r.name || 'Extensão removida' }));
  const body = `<a href="/fontes">← Fontes</a><h1>Fonte: Extensão Navegador</h1><p>Produtos enviados pela extensão instalada manualmente nos navegadores do time entram numa fila própria, processada automaticamente pelo Manager a cada minuto (sem precisar de Spider), com classificação por IA, descrição/SEO e publicação. Mercado Livre é exceção parcial: o link de afiliado só é gerado pelo componente "Compartilhar" da barra de afiliados, no navegador de quem está logado como afiliado — quando a extensão consegue ler esse link, o produto entra na fila normalmente; quando não (não está logado como afiliado), vai para a fila da Spider em vez de ser processado aqui.</p>` +
    `<section class="card ext-card"><h2>Nova extensão</h2><p>Uma chave será gerada para configurar a extensão no navegador, ou escolha uma personalizada (mais fácil de digitar num celular do que uma chave gerada).</p><form class="ext-form" method="post" action="${back}"><label>Nome<input name="name" required maxlength="100" placeholder="Ex.: Notebook do João"></label><label>Chave personalizada (opcional)<input name="key" maxlength="100" placeholder="Deixe em branco para gerar automaticamente"></label><button>Cadastrar extensão</button></form></section>` +
    `<section class="card ext-card"><h2>Extensões cadastradas</h2>${rows || '<div class="queue-empty">Nenhuma extensão cadastrada ainda.</div>'}</section>` +
    queueCard(queueRows);
  return new Response(wrap('Fonte Extensão Navegador', body), { headers });
}

/** Consulta autenticada pela Spider para acompanhar a publicação delegada à extensão. */
export async function spiderExtensionStatus(req: Request, env: Env): Promise<Response> {
  if (req.method !== 'GET') return response({error:'Método não permitido'}, 405);
  const key = req.headers.get('x-api-key') || '';
  if (!idPattern.test(key)) return response({error:'Não autorizado'}, 401);
  const spider = await env.DB.prepare('SELECT id FROM spiders WHERE key_hash=? AND enabled=1').bind(await digest(key.toLowerCase())).first();
  if (!spider) return response({error:'Não autorizado'}, 401);
  const id = Number(new URL(req.url).searchParams.get('id'));
  if (!Number.isSafeInteger(id) || id < 1) return response({error:'Envio inválido'}, 400);
  const row = await env.DB.prepare('SELECT id,url,status,error,site_url FROM discount_queue WHERE id=?').bind(id).first();
  return row ? response({item:row}) : response({error:'Envio não encontrado'}, 404);
}
