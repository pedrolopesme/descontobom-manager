// Vitrine das lojas no site, dentro da gestão de lojas do Manager:
// - aba "Vitrine no site" de /loja?domain=… (categoria, destaque, cor, frase, "Sobre", ícone, logo e banner da loja);
// - aba "Categorias de loja" de /lojas (/lojas/categorias), os filtros do topo de descontobom.com/lojas.
// Os dados ficam no catálogo (CATALOG_DB), lido pelo site; os arquivos vão para o R2 da mídia.
import { adminify } from './admin';
import { CATEGORY_FORM_CSS } from './categories';
import { MAX_FEATURED, STORE_KINDS, STORE_LIMITS, ICON_MIN_SIDE, LOGO_MIN_WIDTH, BANNER_MIN_WIDTH, checkStoreMedia, fileSlug, sameDomain, parseStoreIdentity, storeKeyFromUrl, storeMediaKey, storeMediaUrl, type StoreKind } from './store-media';

interface Env { CATALOG_DB: D1Database; CATEGORY_MEDIA?: R2Bucket }
type Store = { id: number; name: string; domain: string; icon_url: string | null; logo_url: string | null; banner_url: string | null; color: string | null; tagline: string | null; about: string | null; category_id: number | null; featured_rank: number | null };
type StoreCategory = { id: number; name: string; slug: string; position: number; stores: number };
const STORE_COLUMNS = 'id,name,domain,icon_url,logo_url,banner_url,color,tagline,about,category_id,featured_rank';
const SITE = 'https://descontobom.com';
const SWATCHES = ['#FF9900', '#232F3E', '#FFE600', '#EE4D2D', '#0086FF', '#E62E04', '#0033C6', '#FF6500', '#DC2626', '#7732E3'];
const KIND_LABEL: Record<StoreKind, string> = { icon: 'Ícone', logo: 'Logo horizontal', banner: 'Banner' };
const COLUMN: Record<StoreKind, 'icon_url' | 'logo_url' | 'banner_url'> = { icon: 'icon_url', logo: 'logo_url', banner: 'banner_url' };

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const mediaUrl = (url: string | null) => (url ? (url.startsWith('/') ? SITE + url : url) : '');
const CSS = `.pv-logo .vt-ini{width:50px;height:50px;border-radius:12px}.vt-ini{display:grid;place-items:center;font-weight:800;color:#5b25af;background:#f4f0fe!important}.vt-cats{display:grid;gap:10px}.vt-cat{display:flex;align-items:center;gap:12px;padding:14px}.vt-cat form{display:flex;gap:8px;align-items:center;flex-wrap:wrap;flex:1}.vt-cat input{padding:8px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}.vt-cat input[name=position]{width:70px}.vt-cat .count{color:#8a8194;font-size:12px;min-width:70px}.vt-danger{background:#fff!important;color:#b42318!important;border-color:#f3b4b4!important}.vt-new{display:flex;gap:8px;flex-wrap:wrap;align-items:end;padding:16px;margin-bottom:16px}.vt-new label{font-weight:650;font-size:13px}.vt-new input{display:block;margin-top:6px;padding:9px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}.cat-form select{display:block;margin-top:6px;padding:9px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit;min-width:220px}.pv-store{border-radius:16px;border:1px solid var(--line);background:#fff;overflow:hidden}.pv-banner{height:84px;background:linear-gradient(135deg,var(--cat-color),var(--cat-ink));position:relative}.pv-banner img{width:100%;height:100%;object-fit:cover;display:block}.pv-logo{position:absolute;left:14px;bottom:-30px;width:64px;height:64px;border-radius:16px;background:#fff;border:1px solid var(--line);display:grid;place-items:center;overflow:hidden}.pv-logo img{width:50px;height:50px;object-fit:contain}.pv-body{padding:38px 14px 14px;display:grid;gap:4px}.pv-body strong{font-size:16px}.pv-body small{color:#4b5563}.pv-wordmark{max-width:100%;height:40px;object-fit:contain;justify-self:start}`;
const wrap = (content: string, title = 'Lojas') => adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Manager</title><style>${CATEGORY_FORM_CSS}${TABS_CSS}${CSS}</style></head><body><header></header><main>${content}</main></body></html>`, 'stores');
/** Abas da página /lojas (lista de lojas e categorias de loja). */
export const TABS_CSS = `.vt-tabs{display:flex;gap:8px;margin:0 0 18px;flex-wrap:wrap}.vt-tabs a{padding:8px 14px;border-radius:999px;border:1px solid var(--line,#e9e5ef);background:#fff;text-decoration:none;font-weight:650;color:#4b4459}.vt-tabs a[aria-current]{background:#7131d8;border-color:#7131d8;color:#fff}`;
export const storesTabs = (active: 'lojas' | 'categorias') => `<nav class="vt-tabs" aria-label="Gestão de lojas"><a href="/lojas"${active === 'lojas' ? ' aria-current="page"' : ''}>Lojas</a><a href="/lojas/categorias"${active === 'categorias' ? ' aria-current="page"' : ''}>Categorias de loja</a></nav>`;
/** Abas da página de uma loja (/loja?domain=…): leitura pelas Spiders e vitrine no site. */
export const storeTabs = (domain: string, active: 'leitura' | 'vitrine') => {
  const base = `/loja?domain=${encodeURIComponent(domain)}`;
  return `<nav class="vt-tabs" aria-label="Seções da loja"><a href="${base}"${active === 'leitura' ? ' aria-current="page"' : ''}>Leitura (Spiders)</a><a href="${base}&amp;aba=vitrine"${active === 'vitrine' ? ' aria-current="page"' : ''}>Vitrine no site</a></nav>`;
};
const fail = (headers: Record<string, string>, message: string, status = 400, back = '/lojas') => new Response(wrap(`<a class="back-link" href="${esc(back)}">← Voltar</a><div class="card cat-error"><strong>Não foi possível salvar.</strong><p>${esc(message)}</p></div>`), { status, headers });
const missingMigration = (headers: Record<string, string>) => new Response(wrap(`<a class="back-link" href="/lojas">← Voltar para lojas</a><div class="card cat-error"><strong>Falta aplicar a migração da vitrine.</strong><p>Rode <code>npx wrangler d1 execute descontobom-catalogo-mongo-2025 --remote --file=migrations/0003_store_identity.sql</code> na pasta do backoffice e recarregue esta página.</p></div>`), { status: 503, headers });
const icon = (s: Pick<Store, 'name' | 'icon_url' | 'logo_url'>) => (s.icon_url || s.logo_url) ? `<img src="${esc(mediaUrl(s.icon_url || s.logo_url))}" alt="" loading="lazy">` : `<span class="vt-ini">${esc(s.name.charAt(0).toUpperCase())}</span>`;

async function loadCategories(env: Env): Promise<StoreCategory[]> {
  const rows = await env.CATALOG_DB.prepare('SELECT c.id,c.name,c.slug,c.position,(SELECT COUNT(*) FROM stores s WHERE s.category_id=c.id AND s.deleted_at IS NULL) AS stores FROM store_categories c ORDER BY c.position,c.name').all<StoreCategory>();
  return rows.results;
}

function mediaField(kind: StoreKind, current: string | null, enabled: boolean) {
  const hint = kind === 'icon' ? `Quadrado, PNG, WebP ou SVG, mínimo ${ICON_MIN_SIDE} px, até ${STORE_LIMITS.icon.maxBytes / 1024} KB. Aparece nos cartões e nas listas.`
    : kind === 'logo' ? `Logo horizontal com o nome da loja, PNG, WebP ou SVG, mínimo ${LOGO_MIN_WIDTH} px de largura, até ${STORE_LIMITS.logo.maxBytes / 1024} KB. Usado no topo da página da loja e no compartilhamento.`
    : `JPG ou WebP horizontal, ideal 1200×400 (mínimo ${BANNER_MIN_WIDTH} px de largura, proporção ≥ 2:1), até ${STORE_LIMITS.banner.maxBytes / 1024} KB. Fundo do cartão em "Lojas em destaque"; sem banner, o site usa a cor da loja.`;
  const cls = kind === 'banner' ? 'cover' : 'icon';
  return `<fieldset><legend>${KIND_LABEL[kind]}</legend><div class="cat-media">${current ? `<img class="${cls}" src="${esc(mediaUrl(current))}" alt="${KIND_LABEL[kind]} atual">` : ''}<input type="file" name="${kind}" accept="${STORE_LIMITS[kind].types.join(',')}" ${enabled ? '' : 'disabled'}></div>${current ? `<small><label style="display:inline;font-weight:400;margin:0"><input type="checkbox" name="remove_${kind}" value="1">Remover ${kind === 'banner' ? 'o banner' : kind === 'logo' ? 'o logo' : 'o ícone'}</label></small>` : ''}<small>${hint}${enabled ? '' : ' Uploads indisponíveis: o bucket de mídia ainda não está ligado a este Manager.'}</small></fieldset>`;
}

function storeForm(manager: { domain: string; name: string }, s: Store, categories: StoreCategory[], taken: Map<number, string>, enabled: boolean, saved: boolean) {
  const rankOptions = Array.from({ length: MAX_FEATURED }, (_, i) => i + 1).map(n => `<option value="${n}"${s.featured_rank === n ? ' selected' : ''}>${n}º${taken.has(n) && s.featured_rank !== n ? ` (hoje: ${esc(taken.get(n))})` : ''}</option>`).join('');
  return `${saved ? '<div class="success">Vitrine salva. O site atualiza em até 5 minutos.</div>' : ''}<p>Como a loja aparece em <a href="${SITE}/lojas" target="_blank" rel="noopener">descontobom.com/lojas</a> e na página dela. Cadastro no catálogo do site: <strong>${esc(s.name)}</strong> (${esc(s.domain)}).</p>
<div class="cat-layout"><form class="card cat-form" method="post" action="/loja?domain=${encodeURIComponent(manager.domain)}&amp;aba=vitrine" enctype="multipart/form-data" data-preview><input type="hidden" name="name" value="${esc(s.name)}">
<label>Categoria da loja<select name="category_id"><option value="">Sem categoria (aparece só em "Todas")</option>${categories.map(c => `<option value="${c.id}"${s.category_id === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select><small>Gerencie as opções na aba <a href="/lojas/categorias">Categorias de loja</a>.</small></label>
<label>Lojas em destaque<select name="featured_rank"><option value="">Não destacar</option>${rankOptions}</select><small>Posição no topo de /lojas. Escolher uma posição ocupada tira a outra loja do destaque.</small></label>
<fieldset><legend>Cor da marca</legend><div class="cat-row"><input type="color" data-color-picker value="${esc(s.color || '#7732E3')}" aria-label="Escolher cor"><input name="color" maxlength="7" pattern="#[0-9a-fA-F]{6}" placeholder="#7732E3" value="${esc(s.color)}" aria-label="Cor em hexadecimal">${SWATCHES.map(c => `<button type="button" class="cat-swatch" data-swatch="${c}" style="background:${c}" aria-label="Usar ${c}"></button>`).join('')}</div><div class="cat-derived" data-derived></div><small>Fundo do cartão de destaque quando não há banner. O texto sobre ela é sempre calculado com contraste mínimo de 4,5:1.</small></fieldset>
<label>Frase de destaque<input name="tagline" maxlength="80" value="${esc(s.tagline)}" placeholder="Ex.: Os achados que a gente garimpou na Amazon"><small data-count>0/80</small></label>
<label>Sobre a loja<textarea name="about" maxlength="1500" placeholder="Um parágrafo curto sobre a loja: o que vende, formas de pagamento, frete, programa de fidelidade.">${esc(s.about)}</textarea><small>Até 1.500 caracteres. Vai para a página da loja (bloco "Sobre") e ajuda no SEO.</small></label>
${STORE_KINDS.map(k => mediaField(k, s[COLUMN[k]], enabled)).join('')}
<button>Salvar vitrine</button></form>
<aside class="card cat-preview pv" data-preview-card><h2>Prévia do destaque</h2><div class="pv-store"><div class="pv-banner">${s.banner_url ? `<img src="${esc(mediaUrl(s.banner_url))}" alt="">` : ''}<span class="pv-logo">${icon(s)}</span></div><div class="pv-body"><strong data-pv-name>${esc(s.name)}</strong><small data-pv-tagline></small></div></div>${s.logo_url ? `<h2>Logo horizontal</h2><img class="pv-wordmark" src="${esc(mediaUrl(s.logo_url))}" alt="">` : ''}</aside></div>`;
}

async function saveMedia(env: Env, slug: string, kind: StoreKind, file: File): Promise<{ url: string } | { error: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer()), checked = checkStoreMedia(kind, bytes);
  if (!checked.ok) return { error: checked.error };
  const key = await storeMediaKey(slug, kind, bytes, checked.file.ext);
  await env.CATEGORY_MEDIA!.put(key, bytes, { httpMetadata: { contentType: checked.file.type } });
  return { url: storeMediaUrl(key) };
}

/** Moldura da página da loja (/loja?domain=…) com as abas, para a aba "Vitrine no site". */
export const storeFrame = (manager: { domain: string; name: string }, content: string) =>
  wrap(`<a class="back-link" href="/lojas">← Voltar para lojas</a><div class="page-kicker">Lojas</div><h1>${esc(manager.name)}</h1>${storeTabs(manager.domain, 'vitrine')}${content}`, manager.name);



/** Aba "Vitrine no site" da página da loja (/loja?domain=…&aba=vitrine). `page` monta a moldura da página da loja com as abas. */
export async function storeVitrine(request: Request, env: Env, manager: { domain: string; name: string }, page: (content: string) => string, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url);
  try {
    const all = await env.CATALOG_DB.prepare(`SELECT ${STORE_COLUMNS} FROM stores WHERE deleted_at IS NULL`).all<Store>();
    const current = all.results.find(s => sameDomain(s.domain, manager.domain)) ?? null;
    if (!current) return new Response(page(`<div class="card cat-error"><strong>Esta loja ainda não está no catálogo do site.</strong><p>Nenhuma loja do catálogo tem o domínio ${esc(manager.domain)}. Ela aparece aqui depois que a primeira oferta dela for publicada no site.</p></div>`), { headers });
    const back = `/loja?domain=${encodeURIComponent(manager.domain)}&aba=vitrine`;
    if (request.method === 'GET') {
      const categories = await loadCategories(env);
      const taken = new Map(all.results.filter(s => s.featured_rank).map(s => [s.featured_rank as number, s.name]));
      return new Response(page(storeForm(manager, current, categories, taken, !!env.CATEGORY_MEDIA, url.searchParams.has('salvo'))), { headers });
    }
    if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
    if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
    if (Number(request.headers.get('Content-Length')) > 1.3 * 1024 * 1024) return fail(headers, 'Os arquivos somam mais de 1 MB. Reduza o ícone, o logo e o banner.', 413, back);
    const f = await request.formData(), parsed = parseStoreIdentity(f);
    if (!parsed.ok) return fail(headers, parsed.error, 400, back);
    const identity = parsed.value, id = current.id;
    if (identity.categoryId !== null && !(await env.CATALOG_DB.prepare('SELECT 1 FROM store_categories WHERE id=?').bind(identity.categoryId).first())) return fail(headers, 'Categoria não encontrada.', 400, back);
    // Imagens: arquivo novo substitui, "remover" limpa, vazio mantém. Arquivos antigos do Manager saem do R2 só depois de salvar.
    const next: Record<StoreKind, string | null> = { icon: current.icon_url, logo: current.logo_url, banner: current.banner_url }, obsolete: string[] = [];
    const slug = fileSlug(current.name);
    for (const kind of STORE_KINDS) {
      const file = f.get(kind), remove = f.get(`remove_${kind}`) === '1', old = next[kind];
      if (file instanceof File && file.size > 0) {
        if (!env.CATEGORY_MEDIA) return fail(headers, 'Uploads indisponíveis: o bucket de mídia ainda não está ligado a este Manager.', 503, back);
        const saved = await saveMedia(env, slug, kind, file);
        if ('error' in saved) return fail(headers, saved.error, 400, back);
        next[kind] = saved.url;
        if (old && old !== saved.url) obsolete.push(old);
      } else if (remove && old) { next[kind] = null; obsolete.push(old); }
    }
    const statements = [];
    if (identity.featuredRank !== null) statements.push(env.CATALOG_DB.prepare("UPDATE stores SET featured_rank=NULL,updated_at=datetime('now') WHERE featured_rank=? AND id<>?").bind(identity.featuredRank, id));
    statements.push(env.CATALOG_DB.prepare("UPDATE stores SET category_id=?,featured_rank=?,color=?,tagline=?,about=?,icon_url=?,logo_url=?,banner_url=?,updated_at=datetime('now') WHERE id=? AND deleted_at IS NULL")
      .bind(identity.categoryId, identity.featuredRank, identity.color, identity.tagline, identity.about, next.icon, next.logo, next.banner, id));
    await env.CATALOG_DB.batch(statements);
    if (env.CATEGORY_MEDIA) for (const old of obsolete) { const key = storeKeyFromUrl(old); if (key) await env.CATEGORY_MEDIA.delete(key).catch(e => console.error('Falha ao apagar mídia antiga da loja', key, e)); }
    return new Response(null, { status: 303, headers: { Location: back + '&salvo=1', 'Cache-Control': 'no-store' } });
  } catch (error) {
    // Antes da migração 0003 as colunas e a tabela novas não existem: explica o que falta em vez de um erro 500.
    if (/no such (column|table)/i.test(String(error))) return missingMigration(headers);
    throw error;
  }
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Aba "Categorias de loja" de /lojas (/lojas/categorias e /lojas/categorias/:id). */
export async function storeCategoriesPage(request: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url);
  try {
    const match = url.pathname.match(/^\/lojas\/categorias\/(\d+)$/);
    if (request.method === 'GET' && url.pathname === '/lojas/categorias') {
      const categories = await loadCategories(env);
      const notice = url.searchParams.has('salvo') ? '<div class="success">Categoria salva.</div>' : url.searchParams.has('removida') ? '<div class="success">Categoria removida. As lojas dela ficaram sem categoria.</div>' : '';
      return new Response(wrap(`<div class="page-heading"><div><div class="page-kicker">Gerenciamento</div><h1>Lojas</h1><p>As categorias de loja viram os filtros do topo de <a href="${SITE}/lojas" target="_blank" rel="noopener">descontobom.com/lojas</a>. Escolha a categoria de cada loja na aba "Vitrine no site" da loja.</p></div></div>${storesTabs('categorias')}${notice}<form class="card vt-new" method="post" action="/lojas/categorias"><label>Nome<input name="name" required maxlength="40" placeholder="Ex.: Casa e Construção"></label><label>Slug<input name="slug" required maxlength="40" pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="casa-e-construcao"></label><label>Ordem<input name="position" type="number" min="0" max="99" value="${categories.length + 1}" style="width:80px"></label><button>Criar categoria</button></form><div class="vt-cats">${categories.map(c => `<div class="card vt-cat"><form method="post" action="/lojas/categorias/${c.id}"><input name="name" required maxlength="40" value="${esc(c.name)}" aria-label="Nome"><input value="${esc(c.slug)}" readonly aria-label="Slug (fixo)" title="O slug fica fixo para não quebrar links de /lojas?categoria="><input name="position" type="number" min="0" max="99" value="${c.position}" aria-label="Ordem"><span class="count">${c.stores} ${c.stores === 1 ? 'loja' : 'lojas'}</span><button>Salvar</button><button name="action" value="delete" class="vt-danger" data-confirm-msg="Remover a categoria ${esc(c.name)}? As ${c.stores} lojas dela ficam sem categoria.">Remover</button></form></div>`).join('') || '<div class="card empty-state">Nenhuma categoria de loja ainda.</div>'}</div>`), { headers });
    }
    if (!match && url.pathname !== '/lojas/categorias') return new Response('Não encontrado', { status: 404, headers });
    if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
    if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
    const f = await request.formData(), name = String(f.get('name') || '').trim(), position = Number(f.get('position') || 0);
    const back = '/lojas/categorias';
    if (match) {
      const id = Number(match[1]);
      if (f.get('action') === 'delete') {
        await env.CATALOG_DB.batch([env.CATALOG_DB.prepare("UPDATE stores SET category_id=NULL,updated_at=datetime('now') WHERE category_id=?").bind(id), env.CATALOG_DB.prepare('DELETE FROM store_categories WHERE id=?').bind(id)]);
        return new Response(null, { status: 303, headers: { Location: '/lojas/categorias?removida=1', 'Cache-Control': 'no-store' } });
      }
      if (!name || name.length > 40 || !Number.isInteger(position) || position < 0 || position > 99) return fail(headers, 'Dados inválidos. Confira nome e ordem.', 400, back);
      await env.CATALOG_DB.prepare("UPDATE store_categories SET name=?,position=?,updated_at=datetime('now') WHERE id=?").bind(name, position, id).run();
    } else {
      const slug = String(f.get('slug') || '').trim();
      if (!name || name.length > 40 || !SLUG.test(slug) || slug.length > 40 || !Number.isInteger(position) || position < 0 || position > 99) return fail(headers, 'Dados inválidos. Confira nome, slug e ordem.', 400, back);
      if (await env.CATALOG_DB.prepare('SELECT 1 FROM store_categories WHERE slug=?').bind(slug).first()) return fail(headers, 'Já existe uma categoria de loja com este slug.', 409, back);
      await env.CATALOG_DB.prepare('INSERT INTO store_categories(name,slug,position) VALUES(?,?,?)').bind(name, slug, position).run();
    }
    return new Response(null, { status: 303, headers: { Location: '/lojas/categorias?salvo=1', 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (/no such (column|table)/i.test(String(error))) return missingMigration(headers);
    throw error;
  }
}
