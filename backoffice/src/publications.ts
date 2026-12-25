import { adminify, publicationTabs } from './admin';
import { reclassify, optimizeDescription } from './classify';

interface Env { CATALOG_DB: D1Database; DB: D1Database; SETTINGS_ENCRYPTION_KEY?: string }
type Row = { product_id: string; id: number; slug: string; name: string; discounted_price: number; full_price: number; picture: string; url: string; store_name: string; publish_on: string; html_description: string; seo_title: string; seo_description: string; technical_specs: string; selling_points: string; usage_steps: string };
type Named = { product_id: string; name: string };
type Filters = { q: string; store: string; category: string; sort: string; offset: number };

const PER_PAGE = 30;
const SITE = 'https://descontobom.com/promocao/';
const SORTS: Record<string, { label: string; sql: string; index: string }> = {
  recent: { label: 'Mais recentes', sql: 'cl.publish_on DESC, cl.publishing_id DESC', index: 'idx_catalog_latest_date' },
  discount: { label: 'Maior desconto', sql: 'cl.discount DESC, cl.publishing_id DESC', index: 'idx_catalog_latest_discount' },
  price_asc: { label: 'Menor preço', sql: 'cl.price ASC, cl.publishing_id DESC', index: 'idx_catalog_latest_price' },
  price_desc: { label: 'Maior preço', sql: 'cl.price DESC, cl.publishing_id DESC', index: 'idx_catalog_latest_price' },
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const money = (n: number) => { const [i, d] = Math.abs(Number(n) || 0).toFixed(2).split('.'); return 'R$ ' + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + d; };
const pctOf = (price: number, full: number) => full > price && full > 0 && price > 0 ? Math.round((full - price) / full * 100) : 0;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const urlField = (s: string) => { if (!s) return true; try { return ['http:', 'https:'].includes(new URL(s).protocol); } catch { return false; } };
const redirect = (location: string) => new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
const fmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function parseDate(v: string | null | undefined) {
  if (!v) return null;
  let s = v.replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s += 'Z';
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}
function when(v: string | null | undefined, now = Date.now()) {
  const d = parseDate(v);
  if (!d) return { rel: 'sem data', abs: '', iso: '' };
  const m = Math.floor((now - d.getTime()) / 60000), abs = fmt.format(d).replace(',', ' às');
  const rel = m < 1 ? 'agora' : m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.floor(m / 60)} h` : m < 2880 ? 'ontem' : m < 10080 ? `há ${Math.floor(m / 1440)} dias` : abs.slice(0, 10);
  return { rel, abs, iso: d.toISOString() };
}
// Volta para a lista com os mesmos filtros; só aceita caminhos da própria lista.
const safeBack = (v: string | null) => v && /^\/publicacoes(\?[^#]*)?$/.test(v) ? v : '/publicacoes';
const withParam = (path: string, key: string, value: string) => { const u = new URL(path, 'https://x'); u.searchParams.set(key, value); return u.pathname + u.search; };

const STYLE = `<style>
.soft,.button.soft{background:#f4edfd!important;color:#6830bf!important}.soft:hover{background:#e9dafb!important}
.btn-icon{display:inline-flex!important;align-items:center;justify-content:center;width:36px;height:36px;padding:0!important;font-size:15px!important;text-decoration:none}
.hint{font-size:12px;color:#7d7488;margin:6px 0 0}.hint.bad{color:#b43c4c;font-weight:600}
.pct{display:inline-block;background:#e7f7ee;color:#137a4b;font-weight:800;font-size:11px;border-radius:99px;padding:2px 7px}
.flash{border-radius:10px;padding:12px 15px;margin-bottom:18px;font-size:13px;background:#e9f7ee;border:1px solid #c6e8d1;color:#1f6b3a}
.chip{display:inline-block;background:#f3edfc;color:#6234a5;border-radius:99px;padding:2px 8px;font-size:11px;font-weight:600}.chip.warn{background:#fff3df;color:#9a5b00}.chip.dim{background:#f3f2f5;color:#8a8194}
/* lista */
.pub-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:18px}.pub-stat{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px 16px}.pub-stat small{color:#7d7488;font-size:12px}.pub-stat strong{display:block;font-size:22px;letter-spacing:-.4px}
.pub-filters{display:grid;grid-template-columns:minmax(200px,2fr) repeat(3,minmax(140px,1fr)) auto;gap:10px;align-items:end;background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:12px}
.pub-filters label{font-size:11px;font-weight:700;color:#7d7488;text-transform:uppercase;letter-spacing:.5px;display:block}.pub-filters input,.pub-filters select{display:block;width:100%;margin-top:5px;padding:9px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit;background:#fff;font-size:13px}
.pub-active{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 12px;font-size:12px}.pub-active a.chip{text-decoration:none}.pub-active a.chip:after{content:" ×"}
.pub-bar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}.pub-bar form{display:flex;gap:10px;align-items:center}.pub-bar label{display:flex;gap:7px;align-items:center;font-size:13px;font-weight:600;cursor:pointer}.pub-bar .muted{font-size:12px}.pub-bar button,.src-bulkbar button{gap:0!important}
.pub-list{background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.pub{display:grid;grid-template-columns:22px 64px minmax(0,1fr) 130px auto;gap:14px;align-items:center;padding:12px 16px;border-top:1px solid #f1eef4}.pub:first-child{border-top:0}.pub:hover{background:#fcfbfe}.pub:has(input:checked){background:#f8f3ff}
.pub input[type=checkbox],.pub-bar input[type=checkbox]{width:17px;height:17px;accent-color:#7732e3;cursor:pointer}
.pub-img{width:64px;height:64px;object-fit:contain;background:#faf9fc;border:1px solid #f1edf4;border-radius:8px;display:block}.pub-img.broken{visibility:hidden}.pub-thumb{border-radius:8px;background:#f4f2f7 center/24px no-repeat}
.pub-title{font-weight:650;color:#251e34;text-decoration:none;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:14px}.pub-title:hover{color:#6f31d7}
.pub-meta{font-size:12px;color:#857c90;margin:3px 0 6px;display:flex;gap:6px;flex-wrap:wrap}.pub-meta strong{color:#5b4f69;font-weight:650}
.pub-tax{display:flex;gap:4px;flex-wrap:wrap}
.pub-price{text-align:right}.pub-price strong{display:block;font-size:15px;color:#251e34}.pub-price s{font-size:12px;color:#9a91a5;margin-right:4px}
.pub-actions{display:flex;gap:6px;align-items:center}.pub-actions form{margin:0}
.pager{display:flex;justify-content:space-between;align-items:center;margin:16px 0;font-size:13px}.pager a{font-weight:650;text-decoration:none}
@media(max-width:900px){.pub-filters{grid-template-columns:1fr 1fr}.pub-filters .q{grid-column:1/-1}.pub{grid-template-columns:22px 56px minmax(0,1fr);}.pub-price{grid-column:3;text-align:left}.pub-price strong{display:inline;margin-right:6px}.pub-actions{grid-column:3}.pub-stats{grid-template-columns:1fr 1fr}.pub-img{width:56px;height:56px}}
@media(max-width:600px){.pub-stats{grid-template-columns:1fr 1fr 1fr}.pub-stat{padding:10px}.pub-stat strong{font-size:17px}.pub-stat small{font-size:11px}}
/* edição */
.ed-head{display:flex;gap:16px;align-items:center;margin-bottom:18px;flex-wrap:wrap}.ed-head img{width:72px;height:72px;object-fit:contain;background:#fff;border:1px solid var(--line);border-radius:10px}.ed-head h1{font-size:22px;margin:0 0 4px}.ed-head>div:nth-child(2){flex:1;min-width:240px}.ed-head p{margin:0;font-size:13px}.ed-head-actions{display:flex;gap:8px;flex-wrap:wrap}.ed-head-actions form{margin:0}
.ed-layout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:18px;align-items:start}
.ed-main{padding:0!important;overflow:visible}.ed-main .editor-tabs{padding:0 18px;margin:0}.ed-main .editor-panel{padding:22px}
.editor-tabs{display:flex;gap:4px;overflow-x:auto;border-bottom:1px solid var(--line)}.editor-tabs button{background:transparent!important;color:#675b75!important;border-radius:0!important;border-bottom:3px solid transparent!important;padding:14px 12px!important}.editor-tabs button[aria-selected="true"]{color:#6828bc!important;border-bottom-color:#7131d8!important}
.tab-count{display:inline-block;min-width:18px;background:#f0e8fb;color:#6830bf;border-radius:99px;font-size:11px;padding:0 6px;margin-left:4px}
.editor-panel h2{font-size:17px;margin:0 0 4px}.editor-panel>p{margin:0 0 16px;font-size:13px}
.f{display:block;font-weight:650;font-size:13px;margin:0 0 16px}.f input,.f textarea,.f select{display:block;width:100%;margin-top:6px;padding:10px;border:1px solid #d5cede;border-radius:8px;font:inherit;font-weight:400}.f textarea{min-height:90px;resize:vertical}
.f-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px}.count{font-size:11px;color:#8a8194;font-weight:600}.count.over{color:#b43c4c}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.money{position:relative;display:block}.money input{padding-left:36px}.money:before{content:"R$";position:absolute;left:12px;bottom:11px;color:#8a8194;font-size:13px;font-weight:600;pointer-events:none}
.picture-panel{display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin:8px 0 16px;padding:12px;border:1px dashed #ddd4e5;border-radius:10px}.picture-preview{width:120px;height:120px;object-fit:contain;background:#faf9fc;border-radius:8px}.upload-controls{flex:1;min-width:200px;font-size:13px}.upload-controls input[type=file]{display:block;margin:6px 0;font-size:12px}.upload-controls small{display:block;color:#7d7488;margin-top:6px}
.url-row{display:flex;gap:8px;align-items:center;margin-top:6px}.url-row input{flex:1;min-width:0;padding:10px;border:1px solid #d5cede;border-radius:8px;font:inherit}.url-row .button{flex:none}.url-row .button[aria-disabled="true"]{opacity:.45;pointer-events:none}
.editor-toolbar{display:flex;gap:4px;flex-wrap:wrap;padding:8px;border:1px solid #d5cede;border-radius:8px 8px 0 0;background:#f8f6fb;margin-top:6px}.rich-editor{min-height:220px;max-height:520px;overflow:auto;border:1px solid #d5cede;border-top:0;border-radius:0 0 8px 8px;padding:14px;line-height:1.6;font-weight:400}.rich-editor:focus{outline:2px solid #8a4be2;outline-offset:1px}#description-source{width:100%;min-height:200px;padding:10px;border:1px solid #d5cede;border-radius:8px;font:13px ui-monospace,monospace;margin-top:6px}
.serp{border:1px solid var(--line);border-radius:10px;padding:14px 16px;background:#fff;margin-top:4px}.serp-url{font-size:12px;color:#4d5156}.serp-title{color:#1a0dab;font-size:18px;line-height:1.3;margin:3px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.serp-desc{color:#4d5156;font-size:13px;line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ai-box{display:flex;gap:12px;align-items:center;flex-wrap:wrap;background:#f6f0fe;border:1px solid #e8dbfa;border-radius:10px;padding:12px 14px;margin-bottom:18px;font-size:13px;color:#5b4380}
.tax-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:0 0 8px}.tax-head input{max-width:220px;padding:7px 10px;border:1px solid #dcd6e3;border-radius:8px;font:inherit;font-size:13px}
.taxonomy-checks{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:6px;margin:0 0 22px;max-height:330px;overflow:auto;padding:2px}.taxonomy-checks label{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid #ebe6f1;border-radius:8px;font-size:13px;cursor:pointer}.taxonomy-checks label:has(input:checked){border-color:#b993f0;background:#f8f3ff;color:#4d2593;font-weight:600}.taxonomy-checks input{accent-color:#7131d8;margin:0;width:auto!important;flex:none}.taxonomy-checks label{justify-content:flex-start}
.taxonomy-list{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 18px}.taxonomy-item{display:inline-flex;align-items:center;gap:6px;background:#f3edfc;color:#6030a7;border-radius:99px;padding:5px 11px;font-size:13px;font-weight:600;cursor:pointer;user-select:none}.taxonomy-item input{position:absolute;opacity:0;pointer-events:none}.taxonomy-item:after{content:"×";font-weight:800;opacity:.55}.taxonomy-item:has(input:checked){background:#fff0f1;color:#b43c4c;text-decoration:line-through}.taxonomy-item:has(input:checked):after{content:"↺";text-decoration:none}.taxonomy-item:has(input:focus-visible){outline:3px solid #ffbb4a}
.new-tags{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.new-tags .chip{background:#e7f7ee;color:#137a4b}.new-tags .chip:before{content:"+ "}
.ed-savebar{position:sticky;bottom:0;display:flex;gap:10px;align-items:center;justify-content:flex-end;padding:12px 18px;border-top:1px solid var(--line);background:#fffffff2;backdrop-filter:blur(4px);border-radius:0 0 12px 12px;z-index:3}.ed-savebar #ed-dirty{margin-right:auto;font-size:12px;color:#8a8194}.ed-savebar.dirty #ed-dirty{color:#9a5b00;font-weight:650}.ed-savebar.dirty #ed-dirty:before{content:"● "}
.ed-side{position:sticky;top:16px;display:grid;gap:14px}.ed-side .card{padding:16px}.side-label{font-size:11px;font-weight:800;color:#8a50df;text-transform:uppercase;letter-spacing:1px;margin-bottom:10px}
.pv-img{height:170px;display:flex;align-items:center;justify-content:center;background:#faf9fc;border-radius:8px;margin-bottom:10px}.pv-img img{max-width:100%;max-height:160px;object-fit:contain}.pv-name{font-weight:650;font-size:14px;line-height:1.35;margin-bottom:8px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.pv-prices{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.pv-prices strong{font-size:18px}.pv-prices s{color:#9a91a5;font-size:13px}
.checklist{list-style:none;margin:0;padding:0;display:grid;gap:7px;font-size:13px}.checklist li{display:flex;gap:8px;align-items:center;color:#7d7488}.checklist li:before{content:"○";width:18px;height:18px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;background:#f3f2f5;color:#b1aab9;font-size:11px;flex:none}.checklist li.ok{color:#251e34}.checklist li.ok:before{content:"✓";background:#e7f7ee;color:#137a4b;font-weight:800}
.side-meta{font-size:12px;color:#7d7488;display:grid;gap:4px}.side-meta b{color:#3d3349;font-weight:650}
@media(max-width:1000px){.ed-layout{grid-template-columns:1fr}.ed-side{position:static;grid-row:1}.pv-img{height:120px}}
@media(max-width:600px){.two{grid-template-columns:1fr}}
</style>`;

const wrap = (title: string, content: string) => adminify(`<!doctype html><html lang="pt-br"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | DescontoBom Manager</title>${STYLE}</head><body><header></header><main>${content}</main><script src="/editor.js" defer></script></body></html>`, 'publications');

function readFilters(url: URL): Filters {
  const store = url.searchParams.get('store') || '', category = url.searchParams.get('category') || '', sort = url.searchParams.get('sort') || 'recent';
  return {
    q: (url.searchParams.get('q') || '').trim().slice(0, 100),
    store: /^\d{1,15}$/.test(store) ? store : '',
    category: category === 'none' || /^\d{1,15}$/.test(category) ? category : '',
    sort: SORTS[sort] ? sort : 'recent',
    offset: Math.max(0, Math.min(100000, parseInt(url.searchParams.get('offset') || '0', 10) || 0)),
  };
}
function listHref(f: Filters, change: Partial<Filters> = {}) {
  const v = { ...f, offset: 0, ...change }, p = new URLSearchParams();
  if (v.q) p.set('q', v.q); if (v.store) p.set('store', v.store); if (v.category) p.set('category', v.category);
  if (v.sort !== 'recent') p.set('sort', v.sort); if (v.offset) p.set('offset', String(v.offset));
  const s = p.toString();
  return '/publicacoes' + (s ? '?' + s : '');
}

async function listPage(url: URL, db: D1Database, headers: Record<string, string>) {
  const f = readFilters(url), where = ['pb.deleted_at IS NULL', 'p.deleted_at IS NULL'], binds: unknown[] = [];
  if (f.q) { where.push("p.name LIKE ? ESCAPE '\\'"); binds.push('%' + f.q.replace(/[%_\\]/g, '\\$&') + '%'); }
  if (f.store) { where.push('cl.store_id=?'); binds.push(Number(f.store)); }
  if (f.category === 'none') where.push('NOT EXISTS (SELECT 1 FROM product_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.product_id=cl.product_id AND c.deleted_at IS NULL)');
  else if (f.category) { where.push('EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id=cl.product_id AND pc.category_id=?)'); binds.push(Number(f.category)); }
  const since = new Date(Date.now() - 86400000).toISOString();
  // Sem a dica INDEXED BY, o planejador do SQLite/D1 começa a busca por products.deleted_at (quase todo mundo não
  // está deletado, então o índice ali não corta quase nada) e ordena o catálogo inteiro num B-tree temporário antes
  // de aplicar o LIMIT — o /publicacoes ficava lento (e derrubava o D1 sob carga) porque toda consulta da listagem
  // reordenava o catálogo inteiro, mesmo mostrando só 30 itens. Forçando o catalog_latest a entrar pelo índice que já
  // bate com o ORDER BY pedido (ou, com filtro de loja, pelo índice de loja+data, que estreita pra uma loja só antes
  // de ordenar), o SQLite varre só o quanto precisa pra chegar no LIMIT, sem tocar no resto do catálogo.
  const clIndex = f.store ? 'idx_catalog_latest_store_date' : SORTS[f.sort].index;
  const [rows, stats, stores, categories] = await Promise.all([
    db.prepare(`SELECT pb.id,cl.product_id,cl.slug,p.name,p.discounted_price,p.full_price,p.picture,p.url,s.name AS store_name,pb.publish_on FROM catalog_latest cl INDEXED BY ${clIndex} JOIN publishings pb ON pb.id=cl.publishing_id JOIN products p ON p.id=cl.product_id LEFT JOIN stores s ON s.id=cl.store_id WHERE ${where.join(' AND ')} ORDER BY ${SORTS[f.sort].sql} LIMIT ${PER_PAGE + 1} OFFSET ?`).bind(...binds, f.offset).all<Row>(),
    db.prepare('SELECT (SELECT COUNT(*) FROM catalog_latest) AS total,(SELECT COUNT(*) FROM catalog_latest WHERE publish_on>=?) AS recent,(SELECT publish_on FROM catalog_latest ORDER BY publish_on DESC LIMIT 1) AS last').bind(since).first<{ total: number; recent: number; last: string | null }>(),
    db.prepare('SELECT s.id,s.name FROM stores s WHERE EXISTS (SELECT 1 FROM catalog_latest cl WHERE cl.store_id=s.id) ORDER BY s.name').all<{ id: number; name: string }>(),
    db.prepare('SELECT id,name FROM categories WHERE deleted_at IS NULL ORDER BY name').all<{ id: number; name: string }>(),
  ]);
  const results = rows.results.slice(0, PER_PAGE), more = rows.results.length > PER_PAGE;
  const ids = JSON.stringify(results.map(r => r.product_id));
  const [cats, tags] = results.length ? await Promise.all([
    db.prepare('SELECT pc.product_id,c.name FROM product_categories pc JOIN categories c ON c.id=pc.category_id WHERE pc.product_id IN (SELECT value FROM json_each(?)) AND c.deleted_at IS NULL ORDER BY c.name').bind(ids).all<Named>(),
    db.prepare('SELECT pt.product_id,t.name FROM product_tags pt JOIN tags t ON t.id=pt.tag_id WHERE pt.product_id IN (SELECT value FROM json_each(?)) AND t.deleted_at IS NULL ORDER BY t.name').bind(ids).all<Named>(),
  ]) : [{ results: [] as Named[] }, { results: [] as Named[] }];
  const group = (list: Named[]) => { const m = new Map<string, string[]>(); for (const r of list) m.set(r.product_id, [...(m.get(r.product_id) || []), r.name]); return m; };
  const catBy = group(cats.results), tagBy = group(tags.results);
  const here = listHref(f, { offset: f.offset }), from = encodeURIComponent(here), now = Date.now();

  const storeName = stores.results.find(s => String(s.id) === f.store)?.name, catName = f.category === 'none' ? 'Sem categoria' : categories.results.find(c => String(c.id) === f.category)?.name;
  const active = [
    f.q && `<a class="chip" href="${esc(listHref(f, { q: '' }))}" title="Remover filtro">Busca: ${esc(f.q)}</a>`,
    f.store && `<a class="chip" href="${esc(listHref(f, { store: '' }))}" title="Remover filtro">Loja: ${esc(storeName || f.store)}</a>`,
    f.category && `<a class="chip" href="${esc(listHref(f, { category: '' }))}" title="Remover filtro">Categoria: ${esc(catName || f.category)}</a>`,
  ].filter(Boolean);
  const filtered = active.length > 0;

  const flash = (() => { const m = /^off\.(\d+)$/.exec(url.searchParams.get('r') || ''); return m ? `<div class="flash success" role="status">${plural(+m[1], 'oferta desativada', 'ofertas desativadas')}. Pode levar até cinco minutos para sair do site.</div>` : ''; })();

  const items = results.map(r => {
    const pct = pctOf(r.discounted_price, r.full_price), t = when(r.publish_on, now), c = catBy.get(r.product_id) || [], tg = tagBy.get(r.product_id) || [];
    const edit = `/publicacoes/${r.id}?de=${from}`;
    const chips = (c.length ? c.map(n => `<span class="chip">${esc(n)}</span>`).join('') : '<span class="chip warn">Sem categoria</span>') + tg.slice(0, 4).map(n => `<span class="chip dim">#${esc(n)}</span>`).join('') + (tg.length > 4 ? `<span class="chip dim">+${tg.length - 4}</span>` : '');
    return `<article class="pub"><input type="checkbox" name="id" value="${r.id}" form="bulk-off" aria-label="Selecionar ${esc(r.name)}"><a class="pub-thumb" href="${esc(edit)}" tabindex="-1" aria-hidden="true"><img class="pub-img" src="${esc(r.picture)}" alt="" loading="lazy"></a><div><a class="pub-title" href="${esc(edit)}">${esc(r.name)}</a><div class="pub-meta"><strong>${esc(r.store_name || 'Loja desconhecida')}</strong><span>·</span><time datetime="${t.iso}" title="${esc(t.abs)}">${esc(t.rel)}</time><span>·</span><span>#${r.id}</span></div><div class="pub-tax">${chips}</div></div><div class="pub-price"><strong>${money(r.discounted_price)}</strong>${pct ? `<s>${money(r.full_price)}</s><span class="pct">-${pct}%</span>` : ''}</div><div class="pub-actions"><a class="button soft" href="${esc(edit)}">Editar</a><a class="button soft btn-icon" href="${SITE}${encodeURIComponent(r.slug)}" target="_blank" rel="noopener noreferrer" title="Ver no site" aria-label="Ver ${esc(r.name)} no site (abre em nova aba)">↗</a><form method="post" action="/publicacoes/${r.id}/desativar" data-confirm-msg="Desativar “${esc(r.name)}”? A oferta sai do site."><input type="hidden" name="de" value="${esc(here)}"><button class="danger btn-icon" title="Desativar" aria-label="Desativar ${esc(r.name)}">⊘</button></form></div></article>`;
  }).join('');

  const empty = filtered
    ? `<div class="card empty-state"><strong>Nenhuma oferta com esses filtros</strong><p>Tente outro termo ou <a href="/publicacoes">limpe os filtros</a>.</p></div>`
    : '<div class="card empty-state"><strong>Nenhuma oferta publicada</strong><p>As ofertas aparecem aqui assim que as Spiders publicarem.</p></div>';
  const last = when(stats?.last, now);
  const option = (value: string, label: string, current: string) => `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(label)}</option>`;
  const page = Math.floor(f.offset / PER_PAGE) + 1;

  const body = `<div class="page-heading"><div><div class="page-kicker">Catálogo</div><h1>Publicações</h1><p>Encontre, revise e ajuste as ofertas publicadas no site.</p></div><div class="page-actions" style="display:flex;gap:8px;align-items:center"><a class="button" href="${esc(here)}" title="Recarregar a lista com os filtros atuais">↻ Atualizar</a><a class="button soft" href="/publicacoes/configuracoes">⚙ Configurações</a></div></div>
${publicationTabs('descontos')}
${flash}
<section class="pub-stats" aria-label="Resumo"><div class="pub-stat"><small>No site agora</small><strong>${(stats?.total || 0).toLocaleString('pt-BR')}</strong></div><div class="pub-stat"><small>Publicadas nas últimas 24 h</small><strong>${(stats?.recent || 0).toLocaleString('pt-BR')}</strong></div><div class="pub-stat"><small>Última publicação</small><strong title="${esc(last.abs)}">${esc(last.rel)}</strong></div></section>
<form class="pub-filters" method="get" action="/publicacoes" role="search">
<label class="q">Buscar<input type="search" name="q" value="${esc(f.q)}" placeholder="Nome da oferta…" maxlength="100"></label>
<label>Loja<select name="store" data-autosubmit>${option('', 'Todas', f.store)}${stores.results.map(s => option(String(s.id), s.name, f.store)).join('')}</select></label>
<label>Categoria<select name="category" data-autosubmit>${option('', 'Todas', f.category)}${option('none', '⚠ Sem categoria', f.category)}${categories.results.map(c => option(String(c.id), c.name, f.category)).join('')}</select></label>
<label>Ordenar<select name="sort" data-autosubmit>${Object.entries(SORTS).map(([k, v]) => option(k, v.label, f.sort)).join('')}</select></label>
<button>Buscar</button></form>
${filtered ? `<div class="pub-active"><span class="muted">Filtros:</span>${active.join('')}<a href="/publicacoes">Limpar tudo</a></div>` : ''}
${results.length ? `<div class="pub-bar"><form id="bulk-off" method="post" action="/publicacoes/desativar" data-bulk data-confirm-msg="Desativar {n} oferta(s) selecionada(s)? Elas saem do site."><input type="hidden" name="de" value="${esc(here)}"><label><input type="checkbox" data-select-all="bulk-off"> Selecionar página</label><button class="danger" disabled>Desativar selecionadas (<span data-bulk-count>0</span>)</button></form><span class="muted">Mostrando ${f.offset + 1}–${f.offset + results.length}${filtered ? ' com os filtros' : ''}</span></div><div class="pub-list">${items}</div>` : empty}
${f.offset > 0 || more ? `<nav class="pager" aria-label="Paginação">${f.offset > 0 ? `<a href="${esc(listHref(f, { offset: Math.max(0, f.offset - PER_PAGE) }))}">← Anterior</a>` : '<span></span>'}<span class="muted">Página ${page}</span>${more ? `<a href="${esc(listHref(f, { offset: f.offset + PER_PAGE }))}">Próxima →</a>` : '<span></span>'}</nav>` : ''}
<p class="muted">Alterações podem levar até cinco minutos para aparecer no site.</p>`;
  return new Response(wrap('Publicações', body), { headers });
}

async function deactivate(db: D1Database, ids: number[]) {
  if (!ids.length) return 0;
  const found = await db.prepare('SELECT pb.id,pb.product_id FROM publishings pb WHERE pb.id IN (SELECT value FROM json_each(?)) AND pb.deleted_at IS NULL').bind(JSON.stringify(ids)).all<{ id: number; product_id: string }>();
  const now = new Date().toISOString();
  const statements = found.results.flatMap(r => [
    db.prepare('UPDATE publishings SET deleted_at=?,updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM catalog_latest WHERE product_id=? AND publishing_id=?)').bind(now, now, r.id, r.product_id, r.id),
    db.prepare('DELETE FROM catalog_latest WHERE product_id=? AND publishing_id=?').bind(r.product_id, r.id),
  ]);
  if (statements.length) await db.batch(statements);
  return found.results.length;
}

function structuredLines(raw: string, fields: string[]): string {
  try { const items: unknown = JSON.parse(raw || '[]'); if (!Array.isArray(items)) return ''; return items.map(item => fields.map(f => String(item?.[f] || '').replace(/[\r\n|]/g, ' ')).join(' | ').replace(/ \| $/, '')).join('\n'); } catch { return ''; }
}
function structuredFromLines(raw: string, fields: string[], optionalLast = false): Record<string, string>[] {
  const lines = raw.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  if (lines.length > 30) throw new Error('Use no máximo 30 itens em cada seção.');
  return lines.map(line => {
    const parts = line.split('|').map(x => x.trim());
    if (parts.length > fields.length || (!optionalLast && parts.length !== fields.length) || !parts[0] || (!optionalLast && !parts[1]) || parts.some(x => x.length > 1000)) throw new Error('Confira o formato dos detalhes estruturados.');
    if (optionalLast && parts[1] && !/^[A-Za-z0-9_-]{1,64}$/.test(parts[1])) throw new Error('O código do cupom é inválido.');
    return Object.fromEntries(fields.flatMap((field, i) => parts[i] ? [[field, parts[i]]] : []));
  });
}

function editPage(row: Row, id: number, back: string, saved: boolean, categories: { id: number; name: string; selected: number }[], tags: { id: number; name: string }[]) {
  const siteUrl = SITE + encodeURIComponent(row.slug), t = when(row.publish_on), selected = categories.filter(c => c.selected).length;
  const counter = (name: string, rec: number, max: number) => `<span class="count" data-count-for="${name}" data-rec="${rec}" data-max="${max}"></span>`;
  return `<a class="back-link" href="${esc(back)}">← Publicações</a>
${saved ? '<div class="flash success" role="status">Alterações salvas. Podem levar até cinco minutos para aparecer no site.</div>' : ''}
<div class="ed-head"><img src="${esc(row.picture)}" alt="" class="pub-img"><div><div class="page-kicker">Publicação #${id} · ${esc(row.store_name || 'Loja desconhecida')}</div><h1>${esc(row.name)}</h1><p class="muted">Publicada <time datetime="${t.iso}" title="${esc(t.abs)}">${esc(t.rel)}</time>${t.abs ? ` (${esc(t.abs)})` : ''}</p></div>
<div class="ed-head-actions"><a class="button soft" href="${esc(siteUrl)}" target="_blank" rel="noopener noreferrer">Ver no site ↗</a><form method="post" action="/publicacoes/${id}/desativar" data-confirm-msg="Desativar esta oferta? Ela sai do site, e as alterações não salvas serão perdidas."><input type="hidden" name="de" value="${esc(back)}"><button class="danger">Desativar</button></form></div></div>
<div class="ed-layout">
<form id="ed-form" class="card ed-main" method="post" action="/publicacoes/${id}/editar"><input type="hidden" name="de" value="${esc(back)}">
<div class="editor-tabs" role="tablist" aria-label="Seções da oferta" hidden><button type="button" role="tab" id="tab-basic" aria-controls="panel-basic" aria-selected="true">Dados básicos</button><button type="button" role="tab" id="tab-publication" aria-controls="panel-publication" aria-selected="false">Descrição</button><button type="button" role="tab" id="tab-structured" aria-controls="panel-structured" aria-selected="false">Detalhes estruturados</button><button type="button" role="tab" id="tab-seo" aria-controls="panel-seo" aria-selected="false">SEO</button><button type="button" role="tab" id="tab-taxonomy" aria-controls="panel-taxonomy" aria-selected="false">Categorias e tags <span class="tab-count" id="tax-count">${selected}</span></button></div>

<section class="editor-panel" id="panel-basic" role="tabpanel" aria-labelledby="tab-basic"><h2>Dados básicos</h2><p>Nome, preços, imagem e links da oferta.</p>
<label class="f"><span class="f-head">Nome${counter('name', 120, 300)}</span><input required maxlength="300" name="name" value="${esc(row.name)}"></label>
<div class="two"><label class="f">Preço da oferta<span class="money"><input required type="number" inputmode="decimal" min="0.01" step="0.01" name="price" value="${Number(row.discounted_price).toFixed(2)}"></span></label><label class="f">Preço original<span class="money"><input required type="number" inputmode="decimal" min="0" step="0.01" name="full_price" value="${Number(row.full_price || 0).toFixed(2)}"></span></label></div>
<p class="hint" id="ed-discount" role="status" style="margin:-8px 0 16px"></p>
<label class="f" for="picture-url">Imagem<input id="picture-url" type="url" name="picture" maxlength="2048" value="${esc(row.picture)}" placeholder="https://…"></label>
<div class="picture-panel"><img id="picture-preview" class="picture-preview" alt="Prévia da imagem" hidden><span id="picture-empty" class="muted">Informe uma URL ou envie uma imagem.</span><div class="upload-controls"><strong>Enviar outra imagem</strong><input id="picture-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" aria-label="Arquivo de imagem"><button type="button" id="picture-upload" class="soft">Enviar imagem</button><small id="picture-message" role="status">JPEG, PNG, WebP ou GIF, até 10 MB. Salve a oferta para aplicar.</small></div></div>
<div class="f"><label for="partner-url">Link do parceiro (com afiliação)</label><div class="url-row"><input id="partner-url" required type="url" name="url" maxlength="2048" value="${esc(row.url)}"><a id="partner-link" class="button soft" ${urlField(row.url) && row.url ? `href="${esc(row.url)}"` : 'aria-disabled="true"'} target="_blank" rel="noopener noreferrer">Abrir ↗</a></div></div>
<div class="f"><label for="site-url">Página no DescontoBom</label><div class="url-row"><input id="site-url" type="url" value="${esc(siteUrl)}" readonly><a class="button soft" href="${esc(siteUrl)}" target="_blank" rel="noopener noreferrer">Abrir ↗</a></div></div>
</section>

<section class="editor-panel" id="panel-publication" role="tabpanel" aria-labelledby="tab-publication"><h2>Descrição</h2><p>Texto exibido na página da oferta. Ao colar, a formatação externa é removida.</p>
<div class="ai-box"><button type="button" id="optimize-description" data-id="${id}">✦ Otimizar descrição com IA</button><button type="button" id="undo-description-optimization" class="soft" hidden>Desfazer otimização</button><span id="optimize-description-status" role="status" aria-live="polite">Usa o texto atual e o modelo do editor. Revise antes de salvar.</span></div><label class="f" for="description-source" style="margin:0">Descrição</label><div id="editor-toolbar" class="editor-toolbar" role="toolbar" aria-label="Formatação da descrição" hidden><button type="button" data-command="bold" title="Negrito"><strong>N</strong></button><button type="button" data-command="italic" title="Itálico"><em>I</em></button><button type="button" data-command="underline" title="Sublinhado"><u>S</u></button><button type="button" data-command="formatBlock" data-value="h2">Título</button><button type="button" data-command="formatBlock" data-value="p">Parágrafo</button><button type="button" data-command="insertUnorderedList">• Lista</button><button type="button" data-command="insertOrderedList">1. Lista</button><button type="button" data-command="createLink">Link</button><button type="button" data-command="removeFormat">Limpar</button></div><div id="rich-editor" class="rich-editor" contenteditable="true" role="textbox" aria-label="Descrição da oferta" aria-multiline="true" hidden></div><textarea id="description-source" name="description" maxlength="50000">${esc(row.html_description)}</textarea>
</section>

<section class="editor-panel" id="panel-structured" role="tabpanel" aria-labelledby="tab-structured"><h2>Detalhes estruturados</h2><p>Revise as informações geradas pela Spider. Use uma linha por item; separe os campos com |.</p>
<input type="hidden" name="structured_present" value="1">
<label class="f">Ficha técnica <span class="hint">Característica | Valor. Ex.: Resolução | Full HD</span><textarea name="technical_specs" rows="7">${esc(structuredLines(row.technical_specs, ['label','value']))}</textarea></label>
<label class="f">Por que vale a pena <span class="hint">Título | Descrição</span><textarea name="selling_points" rows="7">${esc(structuredLines(row.selling_points, ['title','description']))}</textarea></label>
<label class="f">Como aproveitar a oferta <span class="hint">Instrução | CUPOM (código opcional)</span><textarea name="usage_steps" rows="7">${esc(structuredLines(row.usage_steps, ['text','coupon_code']))}</textarea></label>
</section>

<section class="editor-panel" id="panel-seo" role="tabpanel" aria-labelledby="tab-seo"><h2>SEO</h2><p>Como a oferta aparece no Google. Em branco, o site usa o nome da oferta.</p>
<label class="f"><span class="f-head">Título SEO${counter('seo_title', 60, 300)}</span><input name="seo_title" maxlength="300" value="${esc(row.seo_title)}" placeholder="${esc(row.name)}"></label>
<label class="f"><span class="f-head">Descrição SEO${counter('seo_description', 160, 2000)}</span><textarea name="seo_description" maxlength="2000">${esc(row.seo_description)}</textarea></label>
<div class="side-label">Prévia no Google</div><div class="serp"><div class="serp-url">descontobom.com › promocao › ${esc(row.slug)}</div><div class="serp-title" id="serp-title"></div><div class="serp-desc" id="serp-desc"></div></div>
</section>

<section class="editor-panel" id="panel-taxonomy" role="tabpanel" aria-labelledby="tab-taxonomy"><h2>Categorias e tags</h2><p>As mudanças só valem depois de salvar.</p>
<div class="ai-box"><button type="button" id="reclassify-offer" data-id="${id}">✦ Sugerir com IA</button><span id="reclassify-status" role="status" aria-live="polite">Preenche categorias e tags com base nos dados salvos. Revise antes de salvar.</span></div>
<input type="hidden" name="taxonomy_present" value="1">
<div class="tax-head"><strong>Categorias <span class="muted" id="cat-summary"></span></strong>${categories.length > 12 ? '<input type="search" id="cat-filter" placeholder="Filtrar categorias…" aria-label="Filtrar categorias">' : ''}</div>
<div class="taxonomy-checks">${categories.length ? categories.map(c => `<label><input type="checkbox" name="category" value="${c.id}" ${c.selected ? 'checked' : ''}>${esc(c.name)}</label>`).join('') : '<span class="muted">Nenhuma categoria cadastrada.</span>'}</div>
<strong>Tags vinculadas</strong><p class="hint" style="margin:2px 0 0">Clique numa tag para marcá-la para remoção; clique de novo para manter.</p>
<div class="taxonomy-list">${tags.length ? tags.map(tg => `<label class="taxonomy-item"><input type="checkbox" name="remove_tag" value="${tg.id}" aria-label="Remover ${esc(tg.name)}">${esc(tg.name)}</label>`).join('') : '<span class="muted">Nenhuma tag vinculada.</span>'}</div>
<label class="f" for="new-tags" style="margin-bottom:0">Adicionar tags<input id="new-tags" name="new_tags" maxlength="2500" placeholder="Ex.: Cabelo, Frete grátis"></label><p class="hint">Separe por vírgula. Tags existentes são reaproveitadas.</p><div class="new-tags" id="new-tags-preview"></div>
</section>

<div class="ed-savebar" id="ed-savebar"><span id="ed-dirty">Nenhuma alteração</span><a class="button soft" href="/publicacoes/${id}?de=${encodeURIComponent(back)}">Descartar</a><button>Salvar alterações</button></div>
</form>

<aside class="ed-side" aria-label="Resumo da oferta">
<section class="card"><div class="side-label">Prévia</div><div class="pv-img"><img id="pv-img" alt=""></div><div class="pv-name" id="pv-name"></div><div class="pv-prices"><strong id="pv-price"></strong><s id="pv-full"></s><span class="pct" id="pv-pct"></span></div><div class="muted" style="margin-top:4px">em ${esc(row.store_name || 'loja desconhecida')}</div></section>
<section class="card"><div class="side-label">Checklist <span class="muted" id="check-summary"></span></div><ul class="checklist" id="ed-checklist"><li data-check="picture">Imagem válida</li><li data-check="discount">Desconto exibido</li><li data-check="description">Descrição com conteúdo</li><li data-check="seo">SEO dentro do tamanho</li><li data-check="category">Ao menos uma categoria</li><li data-check="tags">Ao menos uma tag</li></ul></section>
<section class="card side-meta"><div><b>Publicação</b> #${id}</div><div><b>Loja</b> ${esc(row.store_name || '—')}</div><div><b>Publicada</b> ${esc(t.abs || '—')}</div></section>
</aside>
</div>`;
}

export async function publications(request: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url), path = url.pathname, db = env.CATALOG_DB;
  if (path === '/publicacoes' && request.method === 'GET') return listPage(url, db, headers);

  if (path === '/publicacoes/desativar') {
    if (request.method !== 'POST') return new Response('Método não permitido', { status: 405, headers });
    if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
    const data = await request.formData(), ids = [...new Set(data.getAll('id').map(String))];
    if (!ids.length || ids.length > 100 || !ids.every(x => /^[1-9]\d{0,15}$/.test(x))) return new Response('Seleção inválida', { status: 400, headers });
    const n = await deactivate(db, ids.map(Number));
    return redirect(withParam(safeBack(String(data.get('de') || '')), 'r', 'off.' + n));
  }

  const match = path.match(/^\/publicacoes\/(\d+)(?:\/(editar|desativar|reclassificar|otimizar-descricao))?$/);
  if (!match) return new Response('Não encontrado', { status: 404, headers });
  const id = Number(match[1]);
  if (match[2] === 'reclassificar') return reclassify(request, env, id);
  if (match[2] === 'otimizar-descricao') return optimizeDescription(request, env, id);
  const row = await db.prepare(`SELECT pb.id,cl.product_id,cl.slug,p.name,p.discounted_price,p.full_price,p.picture,p.url,s.name AS store_name,pb.publish_on,pb.html_description,pb.seo_title,pb.seo_description,COALESCE(pb.technical_specs,'[]') AS technical_specs,COALESCE(pb.selling_points,'[]') AS selling_points,COALESCE(pb.usage_steps,'[]') AS usage_steps FROM publishings pb JOIN catalog_latest cl ON cl.product_id=pb.product_id AND cl.publishing_id=pb.id JOIN products p ON p.id=cl.product_id LEFT JOIN stores s ON s.id=cl.store_id WHERE pb.id=? AND pb.deleted_at IS NULL AND p.deleted_at IS NULL`).bind(id).first<Row>();
  if (!row) return new Response(wrap('Oferta não encontrada', `<a class="back-link" href="/publicacoes">← Publicações</a><div class="card empty-state"><strong>Oferta não encontrada</strong><p>Ela pode ter sido desativada ou substituída por uma publicação mais recente.</p></div>`), { status: 404, headers });
  const back = safeBack(url.searchParams.get('de'));

  if (request.method === 'GET' && match[2] === 'desativar') return new Response(wrap('Desativar oferta', `<a class="back-link" href="${esc(back)}">← Publicações</a><div class="page-kicker">Publicação #${id}</div><h1>Desativar oferta?</h1><p><strong>${esc(row.name)}</strong> sai do catálogo do site. O histórico é mantido.</p><form method="post" action="/publicacoes/${id}/desativar"><input type="hidden" name="de" value="${esc(back)}"><button class="danger">Confirmar desativação</button> <a class="button soft" href="/publicacoes/${id}?de=${encodeURIComponent(back)}">Cancelar</a></form><p class="muted">O cache do site pode levar até cinco minutos para expirar.</p>`), { headers });

  if (request.method === 'GET' && !match[2]) {
    const [categories, tags] = await Promise.all([
      db.prepare('SELECT c.id,c.name,EXISTS(SELECT 1 FROM product_categories pc WHERE pc.category_id=c.id AND pc.product_id=?) AS selected FROM categories c WHERE c.deleted_at IS NULL ORDER BY c.name').bind(row.product_id).all<{ id: number; name: string; selected: number }>(),
      db.prepare('SELECT t.id,t.name FROM product_tags pt JOIN tags t ON t.id=pt.tag_id WHERE pt.product_id=? AND t.deleted_at IS NULL ORDER BY t.name').bind(row.product_id).all<{ id: number; name: string }>(),
    ]);
    return new Response(wrap('Editar oferta', editPage(row, id, back, url.searchParams.get('salvo') === '1', categories.results, tags.results)), { headers });
  }

  if (request.method !== 'POST' || !match[2]) return new Response('Método não permitido', { status: 405, headers });
  if (request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
  const data = await request.formData(), postedBack = safeBack(String(data.get('de') || ''));
  if (match[2] === 'desativar') { const n = await deactivate(db, [id]); return redirect(withParam(postedBack, 'r', 'off.' + n)); }

  const value = (key: string) => String(data.get(key) || '').trim();
  const name = value('name'), picture = value('picture'), link = value('url'), desc = value('description'), seoTitle = value('seo_title'), seoDescription = value('seo_description');
  const price = Number(value('price')), full = Number(value('full_price'));
  const errors = [
    (!name || name.length > 300) && 'O nome é obrigatório e deve ter até 300 caracteres.',
    (!Number.isFinite(price) || price <= 0) && 'O preço da oferta deve ser maior que zero.',
    (!Number.isFinite(full) || full < 0) && 'O preço original deve ser zero ou positivo.',
    (Number.isFinite(full) && full > 0 && full < price) && 'O preço original deve ser zero ou maior que o preço da oferta.',
    (!link || !urlField(link) || link.length > 2048) && 'O link do parceiro deve ser uma URL http(s) válida.',
    (!urlField(picture) || picture.length > 2048) && 'A imagem deve ser uma URL http(s) válida.',
    desc.length > 50000 && 'A descrição passou de 50 mil caracteres.',
    (seoTitle.length > 300 || seoDescription.length > 2000) && 'Os campos de SEO passaram do limite.',
  ].filter(Boolean) as string[];
  if (errors.length) return new Response(wrap('Dados inválidos', `<a class="back-link" href="/publicacoes/${id}?de=${encodeURIComponent(postedBack)}">← Voltar para a oferta</a><h1>Não foi possível salvar</h1><div class="card" style="padding:18px"><ul>${errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul><p class="muted">Use o botão Voltar do navegador para corrigir sem perder o que digitou.</p></div>`), { status: 400, headers });

  let structured: [string, string, string] | null = null;
  if (data.has('structured_present')) {
    try { structured = [JSON.stringify(structuredFromLines(value('technical_specs'), ['label','value'])), JSON.stringify(structuredFromLines(value('selling_points'), ['title','description'])), JSON.stringify(structuredFromLines(value('usage_steps'), ['text','coupon_code'], true))]; }
    catch (e) { return new Response(wrap('Dados inválidos', `<h1>Não foi possível salvar</h1><p>${esc(e instanceof Error ? e.message : 'Dados inválidos')}</p><p>Use o botão Voltar do navegador para corrigir sem perder o que digitou.</p>`), { status: 400, headers }); }
  }
  const categoryIds = data.getAll('category').map(String), removeIds = data.getAll('remove_tag').map(String);
  const newTagValues = value('new_tags').split(',').map(x => x.trim()).filter(Boolean);
  const tagSlug = (x: string) => x.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]+/g, '');
  const addedTags = new Map<string, string>();
  for (const tagName of newTagValues) { const slug = tagSlug(tagName); if (tagName.length > 80 || slug.length < 2 || slug.length > 100) return new Response('Tag inválida', { status: 400, headers }); addedTags.set(slug, tagName); }
  if (categoryIds.length > 500 || removeIds.length > 500 || newTagValues.length > 30 || ![...categoryIds, ...removeIds].every(x => /^[1-9]\d{0,15}$/.test(x))) return new Response('Categorias ou tags inválidas', { status: 400, headers });
  const now = new Date().toISOString(), discount = full > price ? (full - price) / full : 0;
  const statements = [
    db.prepare('UPDATE products SET name=?,discounted_price=?,full_price=?,discount_percentage=?,picture=?,url=?,description=?,updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM catalog_latest WHERE product_id=? AND publishing_id=?)').bind(name, price, full, discount, picture, link, desc, now, row.product_id, row.product_id, id),
    db.prepare('UPDATE publishings SET name=?,price=?,full_price=?,discount=?,picture=?,url=?,html_description=?,seo_title=?,seo_description=?,updated_at=? WHERE id=? AND EXISTS (SELECT 1 FROM catalog_latest WHERE product_id=? AND publishing_id=?)').bind(name, price, full, discount, picture, link, desc, seoTitle, seoDescription, now, id, row.product_id, id),
    db.prepare('UPDATE catalog_latest SET price=?,discount=? WHERE product_id=? AND publishing_id=?').bind(price, discount, row.product_id, id),
  ];
  if (structured) statements.push(db.prepare(`UPDATE publishings SET technical_specs=?,selling_points=?,usage_steps=? WHERE id=? AND EXISTS (SELECT 1 FROM catalog_latest WHERE product_id=? AND publishing_id=?)`).bind(...structured, id, row.product_id, id));
  if (data.has('taxonomy_present')) {
    const current = 'EXISTS (SELECT 1 FROM catalog_latest WHERE product_id=? AND publishing_id=?)';
    const selected = JSON.stringify(categoryIds.map(Number)), removed = JSON.stringify(removeIds.map(Number));
    statements.push(db.prepare(`DELETE FROM product_categories WHERE product_id=? AND category_id IN (SELECT id FROM categories WHERE deleted_at IS NULL) AND category_id NOT IN (SELECT value FROM json_each(?)) AND ${current}`).bind(row.product_id, selected, row.product_id, id));
    statements.push(db.prepare(`INSERT OR IGNORE INTO product_categories(product_id,category_id) SELECT ?,id FROM categories WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?)) AND ${current}`).bind(row.product_id, selected, row.product_id, id));
    statements.push(db.prepare(`DELETE FROM product_tags WHERE product_id=? AND tag_id IN (SELECT value FROM json_each(?)) AND ${current}`).bind(row.product_id, removed, row.product_id, id));
    for (const [slug, tagName] of addedTags) {
      statements.push(db.prepare(`INSERT OR IGNORE INTO tags(name,slug,created_at,updated_at) SELECT ?,?,?,? WHERE ${current}`).bind(tagName, slug, now, now, row.product_id, id));
      statements.push(db.prepare(`UPDATE tags SET deleted_at=NULL,updated_at=? WHERE slug=? AND deleted_at IS NOT NULL AND ${current}`).bind(now, slug, row.product_id, id));
      statements.push(db.prepare(`INSERT OR IGNORE INTO product_tags(product_id,tag_id) SELECT ?,id FROM tags WHERE slug=? AND deleted_at IS NULL AND ${current}`).bind(row.product_id, slug, row.product_id, id));
    }
    // Recalcula somente as tags afetadas depois de alterar os vínculos, na mesma transação.
    const slugs = JSON.stringify([...addedTags.keys()]);
    statements.push(db.prepare(`INSERT INTO catalog_tag_counts(tag_id,total_products) SELECT t.id,(SELECT COUNT(*) FROM product_tags pt JOIN products p ON p.id=pt.product_id WHERE pt.tag_id=t.id AND p.deleted_at IS NULL) FROM tags t WHERE (t.id IN (SELECT value FROM json_each(?)) OR t.slug IN (SELECT value FROM json_each(?))) AND ${current} ON CONFLICT(tag_id) DO UPDATE SET total_products=excluded.total_products`).bind(removed, slugs, row.product_id, id));
  }
  await db.batch(statements);
  return redirect(`/publicacoes/${id}?salvo=1&de=${encodeURIComponent(postedBack)}`);
}
