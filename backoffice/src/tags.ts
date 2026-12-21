// Gestão das tags no Manager: lista com o total de produtos de cada tag, vitrine de cada tag no site
// (principal, tema, "Tags em alta", nome de exibição, cor, emoji, subtítulo, "Sobre" e relacionadas) e os temas.
// Os dados ficam no catálogo (CATALOG_DB), lido pelo site em /tags e /tags/<slug>.
import { adminify } from './admin';
import { CATEGORY_FORM_CSS } from './categories';
import { TABS_CSS } from './storefront';
import { MAX_FEATURED_TAGS, parseTagIdentity } from './tag-identity.ts';

interface Env { CATALOG_DB: D1Database }
type TagRow = { id: number; name: string; slug: string; display_name: string | null; principal: number; theme_id: number | null; featured_rank: number | null; color: string | null; emoji: string | null; tagline: string | null; about: string | null; related: string | null; total: number };
type Theme = { id: number; name: string; slug: string; emoji: string | null; color: string | null; position: number; tags: number };
const SITE = 'https://descontobom.com';
const PAGE = 60;
const SWATCHES = ['#7732E3', '#2563EB', '#4F46E5', '#059669', '#0F766E', '#D97706', '#DC2626', '#FE1063', '#DB2777', '#F59E0B'];
const COLUMNS = "t.id,t.name,t.slug,t.display_name,t.principal,t.theme_id,t.featured_rank,t.color,t.emoji,t.tagline,t.about,t.related,COALESCE(tc.total_products,0) AS total";
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const num = (n: number) => n.toLocaleString('pt-BR');
const CSS = `.tg-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:16px}.tg-stats div{padding:14px 16px}.tg-stats small{color:#82798e;font-weight:600}.tg-stats strong{display:block;font-size:22px}.tg-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px}.tg-bar a{font-size:12px;font-weight:650;text-decoration:none;border:1px solid var(--line);border-radius:999px;padding:6px 12px;background:#fff;color:#4b4459}.tg-bar a[aria-current]{background:#f3eaff;border-color:#d8c6f7;color:#6b21d8}.tg-bar form{display:flex;gap:6px;margin-left:auto}.tg-bar input,.tg-bar select{padding:8px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}.tg-table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden}.tg-table th{font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:#8a8194;text-align:left;padding:10px 14px;background:#faf9fc}.tg-table td{padding:10px 14px;border-top:1px solid #f1eef4;vertical-align:middle}.tg-table td.n{text-align:right;font-variant-numeric:tabular-nums;font-weight:650}.tg-name{display:flex;align-items:center;gap:10px}.tg-emoji{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:#f4f0fe;flex:none}.tg-name small{display:block;color:#8a8194}.tg-badge{font-size:11px;font-weight:700;border-radius:999px;padding:2px 8px;background:#f3eaff;color:#6b21d8;margin-right:4px;white-space:nowrap}.tg-badge.star{background:#feb62f;color:#4a2a00}.tg-badge.muted{background:#f1f1f6;color:#6b7280}.tg-pages{display:flex;gap:8px;justify-content:center;margin-top:14px}.vt-cats{display:grid;gap:10px}.vt-cat{display:flex;align-items:center;gap:12px;padding:14px}.vt-cat form{display:flex;gap:8px;align-items:center;flex-wrap:wrap;flex:1}.vt-cat input{padding:8px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}.vt-cat input[name=position]{width:70px}.vt-cat input[name=emoji]{width:60px}.vt-cat input[name=color]{width:96px}.vt-cat .count{color:#8a8194;font-size:12px;min-width:70px}.vt-danger{background:#fff!important;color:#b42318!important;border-color:#f3b4b4!important}.vt-new{display:flex;gap:8px;flex-wrap:wrap;align-items:end;padding:16px;margin-bottom:16px}.vt-new label{font-weight:650;font-size:13px}.vt-new input{display:block;margin-top:6px;padding:9px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit}.cat-form select{display:block;margin-top:6px;padding:9px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit;min-width:220px}.cat-form .check{display:flex;gap:8px;align-items:center;font-weight:650}.cat-form .check input{margin:0}.pv-tag{border-radius:16px;border:1px solid var(--cat-border);background:linear-gradient(90deg,var(--cat-tint),#fde7ef);padding:16px;display:grid;gap:6px}.pv-tag b{font-size:11px;letter-spacing:.1em;color:var(--cat-ink)}.pv-tag span{font-size:18px;font-weight:800}.pv-tag small{color:#4b5563}@media(max-width:800px){.tg-stats{grid-template-columns:1fr}.tg-bar form{margin-left:0}}`;
const wrap = (content: string, title = 'Tags') => adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Manager</title><style>${CATEGORY_FORM_CSS}${TABS_CSS}${CSS}</style></head><body><header></header><main>${content}</main></body></html>`, 'tags');
const tabs = (active: 'tags' | 'temas') => `<nav class="vt-tabs" aria-label="Gestão de tags"><a href="/tags"${active === 'tags' ? ' aria-current="page"' : ''}>Tags</a><a href="/tags/temas"${active === 'temas' ? ' aria-current="page"' : ''}>Temas</a></nav>`;
const heading = `<div class="page-heading"><div><div class="page-kicker">Catálogo</div><h1>Tags</h1><p>As tags são muitas: só as <strong>principais</strong> aparecem em <a href="${SITE}/tags" target="_blank" rel="noopener">descontobom.com/tags</a>, agrupadas por tema. As demais continuam com página própria e aparecem na busca de tags.</p></div></div>`;
const fail = (headers: Record<string, string>, message: string, status = 400, back = '/tags') => new Response(wrap(`<a class="back-link" href="${esc(back)}">← Voltar</a><div class="card cat-error"><strong>Não foi possível salvar.</strong><p>${esc(message)}</p></div>`), { status, headers });
const missingMigration = (headers: Record<string, string>) => new Response(wrap(`${heading}<div class="card cat-error"><strong>Falta aplicar a migração das tags.</strong><p>A migração <code>0004_tag_identity.sql</code> roda no próximo deploy do Manager. Para aplicar agora: <code>npx wrangler d1 migrations apply descontobom-catalogo-mongo-2025 --remote</code> na pasta do backoffice.</p></div>`), { status: 503, headers });
const redirect = (location: string) => new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
const title = (t: Pick<TagRow, 'display_name' | 'name'>) => t.display_name || t.name;

async function loadThemes(env: Env): Promise<Theme[]> {
  return (await env.CATALOG_DB.prepare('SELECT h.id,h.name,h.slug,h.emoji,h.color,h.position,(SELECT COUNT(*) FROM tags t WHERE t.theme_id=h.id AND t.principal=1 AND t.deleted_at IS NULL) AS tags FROM tag_themes h ORDER BY h.position,h.name').all<Theme>()).results;
}

async function list(env: Env, url: URL, headers: Record<string, string>) {
  const view = url.searchParams.get('ver') === 'todas' ? 'todas' : 'principais';
  const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
  const theme = url.searchParams.get('tema') || '';
  const page = Math.max(1, Math.min(200, Number(url.searchParams.get('pagina')) || 1));
  const themes = await loadThemes(env);
  const where = ['t.deleted_at IS NULL'], binds: unknown[] = [];
  if (view === 'principais' && !q) where.push('t.principal=1');
  if (theme) { where.push('t.theme_id=(SELECT id FROM tag_themes WHERE slug=?)'); binds.push(theme); }
  if (q) { where.push('(t.name LIKE ? OR t.slug LIKE ? OR t.display_name LIKE ?)'); const like = `%${q.replace(/[%_]/g, '')}%`; binds.push(like, like, like); }
  const [rows, summary] = await Promise.all([
    env.CATALOG_DB.prepare(`SELECT ${COLUMNS} FROM tags t LEFT JOIN catalog_tag_counts tc ON tc.tag_id=t.id WHERE ${where.join(' AND ')} ORDER BY total DESC,t.name LIMIT ? OFFSET ?`).bind(...binds, PAGE + 1, (page - 1) * PAGE).all<TagRow>(),
    env.CATALOG_DB.prepare('SELECT COUNT(*) AS total,SUM(principal=1) AS principais,SUM(featured_rank IS NOT NULL) AS alta FROM tags WHERE deleted_at IS NULL').first<{ total: number; principais: number; alta: number }>(),
  ]);
  const more = rows.results.length > PAGE, items = rows.results.slice(0, PAGE);
  const byTheme = new Map(themes.map(t => [t.id, t]));
  const link = (params: Record<string, string | number | undefined>) => { const s = new URLSearchParams(); for (const [k, v] of Object.entries({ ver: view === 'todas' ? 'todas' : undefined, q: q || undefined, tema: theme || undefined, ...params })) if (v !== undefined && v !== '') s.set(k, String(v)); const qs = s.toString(); return qs ? `/tags?${qs}` : '/tags'; };
  const notice = url.searchParams.has('salvo') ? '<div class="success">Tag salva. O site atualiza em até 5 minutos.</div>' : '';
  const table = items.length ? `<table class="tg-table"><thead><tr><th>Tag</th><th>Tema</th><th>Vitrine</th><th style="text-align:right">Produtos</th><th></th></tr></thead><tbody>${items.map(t => `<tr><td><div class="tg-name"><span class="tg-emoji">${esc(t.emoji || '#')}</span><div><strong>${esc(title(t))}</strong><small>/${esc(t.slug)}${t.display_name ? ` · ${esc(t.name)}` : ''}</small></div></div></td><td>${t.theme_id ? esc(byTheme.get(t.theme_id)?.name || '—') : '<span class="muted">—</span>'}</td><td>${t.featured_rank ? `<span class="tg-badge star">Em alta ${t.featured_rank}º</span>` : ''}${t.principal ? '<span class="tg-badge">Principal</span>' : '<span class="tg-badge muted">Só página própria</span>'}${t.principal && !t.tagline ? '<span class="tg-badge muted">Sem subtítulo</span>' : ''}</td><td class="n">${num(t.total)}</td><td><a class="button" href="/tags/${t.id}">Editar</a></td></tr>`).join('')}</tbody></table>` : '<div class="card empty-state">Nenhuma tag encontrada.</div>';
  return new Response(wrap(`${heading}${tabs('tags')}${notice}<div class="tg-stats"><div class="card"><small>Tags no catálogo</small><strong>${num(summary?.total || 0)}</strong></div><div class="card"><small>Principais (em /tags)</small><strong>${num(summary?.principais || 0)}</strong></div><div class="card"><small>Em alta</small><strong>${num(summary?.alta || 0)} de ${MAX_FEATURED_TAGS}</strong></div></div>
<div class="tg-bar"><a href="/tags"${view === 'principais' && !q ? ' aria-current="page"' : ''}>Principais</a><a href="/tags?ver=todas"${view === 'todas' && !q ? ' aria-current="page"' : ''}>Todas, por número de produtos</a>${themes.map(h => `<a href="${link({ tema: h.slug, pagina: undefined })}"${theme === h.slug ? ' aria-current="page"' : ''}>${esc(h.emoji || '')} ${esc(h.name)}</a>`).join('')}<form method="get" action="/tags" role="search"><input type="search" name="q" value="${esc(q)}" placeholder="Buscar tag" aria-label="Buscar tag"><button>Buscar</button></form></div>
${table}<div class="tg-pages">${page > 1 ? `<a class="button" href="${link({ pagina: page - 1 })}">← Anteriores</a>` : ''}${more ? `<a class="button" href="${link({ pagina: page + 1 })}">Próximas →</a>` : ''}</div>`), { headers });
}

function tagForm(t: TagRow, themes: Theme[], taken: Map<number, string>) {
  const ranks = Array.from({ length: MAX_FEATURED_TAGS }, (_, i) => i + 1).map(n => `<option value="${n}"${t.featured_rank === n ? ' selected' : ''}>${n}º${taken.has(n) && t.featured_rank !== n ? ` (hoje: ${esc(taken.get(n))})` : ''}</option>`).join('');
  return `<a class="back-link" href="/tags">← Voltar para as tags</a><h1>${esc(title(t))}</h1><p>/${esc(t.slug)} · ${num(t.total)} produtos · <a href="${SITE}/tags/${esc(t.slug)}" target="_blank" rel="noopener">ver no site ↗</a>. O nome original e o slug vêm do classificador e não mudam aqui.</p>
<div class="cat-layout"><form class="card cat-form" method="post" data-preview><input type="hidden" name="name" value="${esc(title(t))}">
<label class="check"><input type="checkbox" name="principal" value="1"${t.principal ? ' checked' : ''}>Tag principal: aparece em /tags</label><small style="margin-top:-12px">Escolher tema ou posição "em alta" já torna a tag principal.</small>
<label>Tema<select name="theme_id"><option value="">Sem tema</option>${themes.map(h => `<option value="${h.id}"${t.theme_id === h.id ? ' selected' : ''}>${esc(h.emoji || '')} ${esc(h.name)}</option>`).join('')}</select><small>Agrupa a tag em "Explore por tema". Gerencie na aba <a href="/tags/temas">Temas</a>.</small></label>
<label>Tags em alta<select name="featured_rank"><option value="">Não destacar</option>${ranks}</select><small>Os ${MAX_FEATURED_TAGS} cartões do topo de /tags. Escolher uma posição ocupada tira a outra tag.</small></label>
<label>Nome de exibição<input name="display_name" maxlength="40" value="${esc(t.display_name)}" placeholder="${esc(t.name)}"><small>Título nas páginas do site (ex.: "50% OFF" em vez de "50 Porcento OFF"). Vazio usa o nome original.</small></label>
<fieldset><legend>Cor</legend><div class="cat-row"><input type="color" data-color-picker value="${esc(t.color || '#7732E3')}" aria-label="Escolher cor"><input name="color" maxlength="7" pattern="#[0-9a-fA-F]{6}" placeholder="#7732E3" value="${esc(t.color)}" aria-label="Cor em hexadecimal">${SWATCHES.map(c => `<button type="button" class="cat-swatch" data-swatch="${c}" style="background:${c}" aria-label="Usar ${c}"></button>`).join('')}</div><div class="cat-derived" data-derived></div><small>Cor do cartão em "Tags em alta" e do topo da página da tag. Vazio = roxo do site.</small></fieldset>
<label>Selo (emoji)<input name="emoji" maxlength="8" style="width:90px" value="${esc(t.emoji)}"></label>
<label>Subtítulo<input name="tagline" maxlength="120" value="${esc(t.tagline)}" placeholder="Ex.: Produtos pela metade do preço (ou menos), checados todo dia."><small>Até 120 caracteres. Aparece sob o título da página da tag e no cartão.</small></label>
<label>Sobre a tag<textarea name="about" maxlength="1500" placeholder="Explique o que entra nesta tag e o que vale olhar antes de comprar.">${esc(t.about)}</textarea><small>Até 1.500 caracteres. Bloco "Sobre a tag" da página, importante para o SEO.</small></label>
<label>Tags relacionadas<input name="related" maxlength="300" value="${esc(t.related)}" placeholder="frete-gratis, achadinhos, cupom"><small>Até 6 slugs separados por vírgula. Aparecem no topo da página da tag.</small></label>
<button>Salvar tag</button></form>
<aside class="card cat-preview pv" data-preview-card><h2>Prévia do topo</h2><div class="pv-tag"><b><span data-pv-emoji></span> TAG</b><span>Ofertas com ${esc(title(t))}</span><small data-pv-tagline></small></div><span class="pv-chip"><span data-pv-emoji></span><span data-pv-name>${esc(title(t))}</span></span></aside></div>`;
}

async function edit(request: Request, env: Env, url: URL, id: number, headers: Record<string, string>) {
  const current = await env.CATALOG_DB.prepare(`SELECT ${COLUMNS} FROM tags t LEFT JOIN catalog_tag_counts tc ON tc.tag_id=t.id WHERE t.id=? AND t.deleted_at IS NULL`).bind(id).first<TagRow>();
  if (!current) return new Response('Tag não encontrada', { status: 404, headers });
  const back = `/tags/${id}`;
  if (request.method === 'GET') {
    const [themes, featured] = await Promise.all([loadThemes(env), env.CATALOG_DB.prepare('SELECT name,display_name,featured_rank FROM tags WHERE featured_rank IS NOT NULL AND deleted_at IS NULL').all<{ name: string; display_name: string | null; featured_rank: number }>()]);
    return new Response(wrap(tagForm(current, themes, new Map(featured.results.map(r => [r.featured_rank, r.display_name || r.name]))), title(current)), { headers });
  }
  if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
  if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
  const parsed = parseTagIdentity(await request.formData(), current.slug);
  if (!parsed.ok) return fail(headers, parsed.error, 400, back);
  const v = parsed.value;
  if (v.themeId !== null && !(await env.CATALOG_DB.prepare('SELECT 1 FROM tag_themes WHERE id=?').bind(v.themeId).first())) return fail(headers, 'Tema não encontrado.', 400, back);
  if (v.related.length) {
    const found = await env.CATALOG_DB.prepare(`SELECT slug FROM tags WHERE deleted_at IS NULL AND slug IN (${v.related.map(() => '?').join(',')})`).bind(...v.related).all<{ slug: string }>();
    const missing = v.related.filter(s => !found.results.some(r => r.slug === s));
    if (missing.length) return fail(headers, `Tags relacionadas não encontradas: ${missing.join(', ')}.`, 400, back);
  }
  const statements = [];
  if (v.featuredRank !== null) statements.push(env.CATALOG_DB.prepare("UPDATE tags SET featured_rank=NULL,updated_at=datetime('now') WHERE featured_rank=? AND id<>?").bind(v.featuredRank, id));
  statements.push(env.CATALOG_DB.prepare("UPDATE tags SET display_name=?,principal=?,theme_id=?,featured_rank=?,color=?,emoji=?,tagline=?,about=?,related=?,updated_at=datetime('now') WHERE id=? AND deleted_at IS NULL")
    .bind(v.displayName, v.principal, v.themeId, v.featuredRank, v.color, v.emoji, v.tagline, v.about, v.related.join(',') || null, id));
  await env.CATALOG_DB.batch(statements);
  return redirect('/tags?salvo=1');
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
async function themesPage(request: Request, env: Env, url: URL, headers: Record<string, string>) {
  const match = url.pathname.match(/^\/tags\/temas\/(\d+)$/);
  if (request.method === 'GET' && url.pathname === '/tags/temas') {
    const themes = await loadThemes(env);
    const notice = url.searchParams.has('salvo') ? '<div class="success">Tema salvo.</div>' : url.searchParams.has('removido') ? '<div class="success">Tema removido. As tags dele ficaram sem tema.</div>' : '';
    return new Response(wrap(`${heading}${tabs('temas')}${notice}<p>Os temas viram os grupos de "Explore por tema" em /tags. Escolha o tema de cada tag na edição da tag.</p><form class="card vt-new" method="post" action="/tags/temas"><label>Nome<input name="name" required maxlength="40" placeholder="Ex.: Pet"></label><label>Slug<input name="slug" required maxlength="40" pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="pet"></label><label>Emoji<input name="emoji" maxlength="8" style="width:70px"></label><label>Cor<input name="color" maxlength="7" placeholder="#7732E3" style="width:100px"></label><label>Ordem<input name="position" type="number" min="0" max="99" value="${themes.length + 1}" style="width:80px"></label><button>Criar tema</button></form><div class="vt-cats">${themes.map(h => `<div class="card vt-cat"><form method="post" action="/tags/temas/${h.id}"><input name="emoji" maxlength="8" value="${esc(h.emoji)}" aria-label="Emoji"><input name="name" required maxlength="40" value="${esc(h.name)}" aria-label="Nome"><input value="${esc(h.slug)}" readonly aria-label="Slug (fixo)"><input name="color" maxlength="7" value="${esc(h.color)}" placeholder="#7732E3" aria-label="Cor"><input name="position" type="number" min="0" max="99" value="${h.position}" aria-label="Ordem"><span class="count">${h.tags} ${h.tags === 1 ? 'tag' : 'tags'}</span><button>Salvar</button><a class="button" href="/tags?tema=${esc(h.slug)}" style="background:#fff;color:#6b21d8;border-color:#d8c6f7">Ver tags</a><button name="action" value="delete" class="vt-danger" data-confirm-msg="Remover o tema ${esc(h.name)}? As ${h.tags} tags dele ficam sem tema (continuam principais).">Remover</button></form></div>`).join('') || '<div class="card empty-state">Nenhum tema ainda.</div>'}</div>`), { headers });
  }
  if (!match && url.pathname !== '/tags/temas') return new Response('Não encontrado', { status: 404, headers });
  if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
  if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
  const f = await request.formData(), name = String(f.get('name') || '').trim(), position = Number(f.get('position') || 0);
  const emoji = String(f.get('emoji') || '').trim(), color = String(f.get('color') || '').trim().toUpperCase();
  const back = '/tags/temas';
  if (match && f.get('action') === 'delete') {
    const id = Number(match[1]);
    await env.CATALOG_DB.batch([env.CATALOG_DB.prepare("UPDATE tags SET theme_id=NULL,updated_at=datetime('now') WHERE theme_id=?").bind(id), env.CATALOG_DB.prepare('DELETE FROM tag_themes WHERE id=?').bind(id)]);
    return redirect('/tags/temas?removido=1');
  }
  if (!name || name.length > 40 || !Number.isInteger(position) || position < 0 || position > 99 || [...emoji].length > 2 || (color && !HEX.test(color))) return fail(headers, 'Dados inválidos. Confira nome, emoji, cor (#RRGGBB) e ordem.', 400, back);
  if (match) {
    await env.CATALOG_DB.prepare("UPDATE tag_themes SET name=?,emoji=?,color=?,position=?,updated_at=datetime('now') WHERE id=?").bind(name, emoji || null, color || null, position, Number(match[1])).run();
  } else {
    const slug = String(f.get('slug') || '').trim();
    if (!SLUG.test(slug) || slug.length > 40) return fail(headers, 'Slug inválido. Use letras minúsculas, números e hífens.', 400, back);
    if (await env.CATALOG_DB.prepare('SELECT 1 FROM tag_themes WHERE slug=?').bind(slug).first()) return fail(headers, 'Já existe um tema com este slug.', 409, back);
    await env.CATALOG_DB.prepare('INSERT INTO tag_themes(name,slug,emoji,color,position) VALUES(?,?,?,?,?)').bind(name, slug, emoji || null, color || null, position).run();
  }
  return redirect('/tags/temas?salvo=1');
}

export async function tags(request: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (url.pathname === '/tags' && request.method === 'GET') return await list(env, url, headers);
    if (url.pathname === '/tags/temas' || /^\/tags\/temas\/\d+$/.test(url.pathname)) return await themesPage(request, env, url, headers);
    const one = url.pathname.match(/^\/tags\/(\d+)$/);
    if (one) return await edit(request, env, url, Number(one[1]), headers);
    return new Response('Não encontrado', { status: 404, headers });
  } catch (error) {
    // Antes da migração 0004 as colunas e a tabela novas não existem: explica o que falta em vez de um erro 500.
    if (/no such (column|table)/i.test(String(error))) return missingMigration(headers);
    throw error;
  }
}
