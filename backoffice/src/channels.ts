import { adminify } from './admin';
import { adapters } from './adapters';
import { encrypt } from './crypto';
import { TZ, localParts, minutes, validTime, parseFilters, parseList, pickOffers, runSchedule, credentialOf, type Env, type Filters, type Schedule } from './dispatch';

type Channel = { id: number; kind: string; name: string; target: string; credential: string | null; enabled: number; created_at: string };
type ChannelStats = Channel & { schedules: number; sent7: number; last_status: string | null; last_at: string | null };
type Log = { id: number; schedule_id: number | null; name: string | null; slug: string | null; status: string; detail: string | null; sent_at: string; schedule_name: string | null };
type Named = { name: string; slug: string };
type StoreRow = { id: number; name: string };
type Src = { get(name: string): unknown; getAll(name: string): unknown[] };

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const DAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DAYS_LONG = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const SITE = 'https://descontobom.com/promocao/';
const FLASH: Record<string, [string, string]> = {
  criado: ['ok', 'Canal cadastrado. Envie um teste para confirmar que o bot consegue publicar.'], salvo: ['ok', 'Alterações salvas.'],
  agendado: ['ok', 'Agendamento salvo.'], removido: ['ok', 'Removido.'],
  teste_ok: ['ok', 'Mensagem de teste enviada ao canal.'], teste_erro: ['err', 'O teste falhou. Veja o motivo no histórico.'],
  enviado: ['ok', 'Oferta enviada agora.'], vazio: ['err', 'Nenhuma oferta disponível com estes critérios agora.'], falhou: ['err', 'O envio falhou. Veja o motivo no histórico.'],
};
const PLANE = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M21.4 3.6 2.9 10.7c-1.3.5-1.2 1.3-.2 1.6l4.7 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.4l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.5c.3-1.3-.5-1.9-1.4-1.2ZM9.6 14.2l8.6-5.4c.4-.3.8-.1.5.2l-7.3 6.6-.3 3.1-1.5-4.5Z"/></svg>';

const css = `
.pill{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:700;padding:3px 9px;border-radius:99px;white-space:nowrap}.pill:before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.pill-on{background:#e6f6ec;color:#17713a}.pill-off{background:#f1eef5;color:#7a7186}.pill-err{background:#ffe9ec;color:#b43c4c}.pill-mode{background:#f3eaff;color:#6830bf}.pill-mode:before{display:none}
.btn2{background:#f4edfd!important;color:#6830bf!important}.btn2:hover{background:#eadcfd!important}.btn-ghost{background:transparent!important;color:#6d6478!important;border:1px solid #e3dde9!important}.btn-ghost:hover{color:#b43c4c!important;border-color:#f3c5cc!important}
button.armed{background:#e2a400!important;color:#2b2038!important}
.flash{display:flex;gap:10px;align-items:center;padding:12px 16px;border-radius:10px;margin-bottom:20px;font-weight:600;transition:opacity .4s,max-height .4s;max-height:80px;overflow:hidden}.flash.ok{background:#e6f6ec;color:#17713a}.flash.err{background:#ffe9ec;color:#b43c4c}.flash.fade{opacity:0;max-height:0;padding:0 16px;margin:0}
.ch-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}.ch-card{padding:20px;display:flex;flex-direction:column;gap:16px;transition:box-shadow .15s,border-color .15s}.ch-card:hover{border-color:#d8c6f3;box-shadow:0 6px 22px #3a1a6b14}.ch-card.is-off{opacity:.7}
.ch-top{display:flex;gap:12px;align-items:center}.ch-ico{width:42px;height:42px;border-radius:12px;background:#e7f3fc;color:#229ed9;display:grid;place-items:center;flex:none}.ch-top h2{margin:0;font-size:16px;line-height:1.2}.ch-top .muted{display:block}.ch-top .grow{flex:1;min-width:0}
.kv{display:grid;grid-template-columns:1fr 1fr;gap:10px}.kv div{background:#faf8fd;border-radius:10px;padding:9px 11px}.kv small{display:block;font-size:11px;color:#82798e;font-weight:600}.kv b{font-size:14px}
.ch-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;border-top:1px solid #f0edf3;padding-top:14px}
.empty{text-align:center;padding:42px 20px}.empty .ch-ico{margin:0 auto 14px;width:56px;height:56px}.empty h2{margin:0 0 6px}
details.new-ch{margin-top:22px;padding:0}details.new-ch>summary{list-style:none;cursor:pointer;padding:18px 22px;font-weight:700;color:#6830bf;display:flex;align-items:center;gap:8px}details.new-ch>summary::-webkit-details-marker{display:none}details.new-ch[open]>summary{border-bottom:1px solid #f0edf3}.new-body{display:grid;grid-template-columns:1.3fr 1fr;gap:26px;padding:22px}
.steps{margin:0;padding:0;list-style:none;counter-reset:s}.steps li{counter-increment:s;position:relative;padding:0 0 14px 36px;font-size:13px;color:#4b3f5c}.steps li:before{content:counter(s);position:absolute;left:0;top:-1px;width:24px;height:24px;border-radius:50%;background:#f3eaff;color:#6830bf;font-weight:800;font-size:12px;display:grid;place-items:center}.steps code{background:#f4f1f7;padding:1px 5px;border-radius:5px}
.hero{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;margin-bottom:20px}.hero h1{display:flex;align-items:center;gap:10px;margin:2px 0 4px}.hero .ch-ico{width:46px;height:46px}.hero-l{display:flex;gap:14px;align-items:center}
.stats4{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:20px}.stats4 .card{padding:14px 16px}.stats4 small{display:block;font-size:12px;color:#82798e;font-weight:600}.stats4 b{display:block;font-size:19px;margin-top:4px}.stats4 b.err{color:#b43c4c}
.sec{padding:22px;margin-bottom:20px}.sec-h{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px}.sec-h h2{margin:0;font-size:17px}.sec-h p{margin:2px 0 0;font-size:13px}
.week-wrap{overflow-x:auto;margin:0 -4px;padding:0 4px 4px}.week{display:grid;grid-template-columns:44px repeat(7,minmax(96px,1fr));min-width:760px}.wh{text-align:center;font-size:11px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;color:#82798e;padding:0 0 8px}.wh.today{color:#6830bf}.wh.today:after{content:"hoje";display:block;font-size:9px;letter-spacing:.4px;color:#a37be6}
.axis{position:relative}.axis span{position:absolute;right:8px;transform:translateY(-50%);font-size:10px;color:#a39bad;font-variant-numeric:tabular-nums}
.wcol{position:relative;border-left:1px solid #eeeaf2;background-image:repeating-linear-gradient(to bottom,#eeeaf2 0 1px,transparent 1px var(--px))}.wcol:last-child{border-right:1px solid #eeeaf2}.wcol.today{background-color:#faf6ff}
.wev{position:absolute;height:24px;border-left:3px solid;border-radius:6px;padding:3px 6px;font-size:11px;line-height:18px;text-decoration:none;color:#2b2038;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 1px 2px #0000000d;transition:transform .1s;z-index:1}.wev:hover{transform:scale(1.03);z-index:3}.wev b{font-variant-numeric:tabular-nums}.wev.off{opacity:.4;filter:grayscale(.7)}
.now{position:absolute;left:-1px;right:0;height:2px;background:#e0445a;z-index:2}.now:before{content:"";position:absolute;left:-4px;top:-3px;width:8px;height:8px;border-radius:50%;background:#e0445a}
.sc{display:grid;grid-template-columns:4px 1fr auto;gap:16px;padding:16px 0;border-top:1px solid #f0edf3;align-items:center}.sc:first-of-type{border-top:0}.sc-bar{align-self:stretch;border-radius:4px}.sc h3{margin:0;font-size:15px;display:flex;flex-wrap:wrap;align-items:center;gap:8px}.sc-sum{margin:4px 0 8px;font-size:13px;color:#4b3f5c}.sc.is-off .sc-bar{background:#d5d0db!important}.sc.is-off h3,.sc.is-off .sc-sum{color:#8f879a}
.fchips{display:flex;flex-wrap:wrap;gap:6px}.fchip{font-size:11.5px;background:#f6f4f9;border:1px solid #ece8f0;color:#5a4f68;padding:2px 8px;border-radius:6px}.sc-next{font-size:12px;color:#82798e;margin-top:8px}.sc-next b{color:#4b3f5c}
.sc-act{display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end}.sc-act form{margin:0}.sc-act .button,.sc-act button:not(.switch){padding:7px 11px;font-size:12px}
.hist{display:grid;grid-template-columns:92px 1fr auto;gap:12px;align-items:center;padding:10px 0;border-top:1px solid #f4f1f7;font-size:13px}.hist:first-of-type{border-top:0}.hist time{color:#82798e;font-variant-numeric:tabular-nums;font-size:12px}.hist a{color:#2b2038;font-weight:600;text-decoration:none}.hist a:hover{color:#6830bf;text-decoration:underline}.hist .muted{display:block}
details.cfg>summary{cursor:pointer;font-weight:700;font-size:15px;list-style:none}details.cfg>summary::-webkit-details-marker{display:none}details.cfg>summary:after{content:" ▾";color:#a39bad}details.cfg[open]>summary{margin-bottom:16px}
.f label.lbl{display:block;font-weight:650;font-size:12px;color:#45394f;margin:0 0 6px}.f input[type=text],.f input[type=number],.f input[type=time],.f input[type=search],.f input[type=password],.f select{width:100%;padding:10px 11px;border:1px solid #dcd6e3;border-radius:8px;font:inherit;background:#fff}.f input:focus,.f select:focus{outline:none;border-color:#9b6ce8;box-shadow:0 0 0 3px #7131d824}
.f .block{margin-bottom:18px}.f .two{display:grid;grid-template-columns:1fr 1fr;gap:14px}.f .three{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.hint{font-size:12px;color:#82798e;margin-top:5px}
.chips{display:flex;flex-wrap:wrap;gap:7px}.chip{position:relative}.chip input{position:absolute;opacity:0;inset:0;cursor:pointer;margin:0}.chip span{display:inline-block;padding:7px 13px;border:1px solid #ddd5e8;border-radius:99px;background:#fff;font-size:13px;font-weight:600;color:#4b3f5c;transition:background .12s}.chip:hover span{border-color:#b996ee}.chip input:checked+span{background:#7131d8;border-color:#7131d8;color:#fff}.chip input:focus-visible+span{outline:3px solid #ffb934;outline-offset:2px}.chip[hidden]{display:none}
.days .chip span{min-width:52px;text-align:center}.mini{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.mini button{padding:5px 10px!important;font-size:12px!important;background:#f4edfd!important;color:#6830bf!important}
.chip-search{max-width:260px;margin-bottom:9px}
.tchips{display:flex;flex-wrap:wrap;gap:7px;min-height:36px;align-items:center}.tchip{display:inline-flex;align-items:center;gap:4px;background:#f3eaff;color:#5b25b4;border-radius:8px;padding:5px 5px 5px 11px;font-weight:700;font-size:13px;font-variant-numeric:tabular-nums}.tchip .tx{background:transparent!important;color:#8a6bbf!important;padding:0 6px!important;font-size:16px!important;line-height:1}.tchip .tx:hover{color:#b43c4c!important}
.adder{display:flex;gap:8px;margin-top:10px;max-width:340px}.adder input{flex:1}
.modes{display:grid;grid-template-columns:1fr 1fr;gap:12px}.mode{position:relative;display:block;border:1.5px solid #e3dde9;border-radius:12px;padding:14px 16px 14px 44px;cursor:pointer}.mode input{position:absolute;left:16px;top:17px;accent-color:#7131d8;width:16px;height:16px}.mode b{display:block;font-size:14px}.mode small{color:#82798e}.mode:has(input:checked){border-color:#7131d8;background:#faf6ff}
.f:has(input[name=mode][value=latest]:checked) .filters{display:none}.filters{border-top:1px dashed #e3dde9;margin-top:18px;padding-top:18px}
.form-sec{padding:22px;margin-bottom:16px}.form-sec h2{margin:0 0 4px;font-size:16px}.form-sec>.hint{margin:0 0 16px}
.sched-layout{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:20px;align-items:start;margin-top:18px}.pv{position:sticky;top:18px;display:grid;gap:14px}.pv-card{padding:18px}.pv-kicker{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:1px;color:#a39bad;margin-bottom:8px}.pv-sum{margin:0;font-size:15px;line-height:1.45;color:#2b2038;font-weight:600}.pv-next{margin-top:10px;font-size:13px;color:#6d6478}
.tg{background:#7ba0c4 linear-gradient(160deg,#94b7d6,#6c93b9);border-radius:12px;padding:12px}.tg-head{font-size:12px;font-weight:700;color:#fff;margin:0 0 8px 4px;opacity:.9}.tg-bubble{background:#fff;border-radius:12px 12px 12px 4px;overflow:hidden;max-width:300px;font-size:13px;line-height:1.4;box-shadow:0 1px 2px #0002}.tg-img{display:block;width:100%;max-height:220px;object-fit:cover;background:#eee}.tg-cap{padding:8px 10px 4px}.tg-cap p{margin:0 0 6px}.tg-link{color:#2a7ab8}.tg-time{text-align:right;font-size:11px;color:#9aa;padding:0 10px 6px}.tg-btn{display:block;margin-top:6px;max-width:300px;background:#ffffff40;color:#fff;font-weight:700;font-size:13px;text-align:center;border-radius:8px;padding:8px}.tg-btn[hidden]{display:none}.tg-empty{padding:16px;color:#82798e;font-size:13px}
.pv-list{list-style:none;margin:0;padding:0;display:grid;gap:8px;transition:opacity .2s}.pv-list.loading{opacity:.45}.pv-list li{display:grid;grid-template-columns:40px 1fr;gap:10px;align-items:center;padding:6px;border-radius:9px}.pv-list li.next{background:#faf6ff}.pv-list img{width:40px;height:40px;border-radius:7px;object-fit:cover;background:#f1eef5}.pv-t{min-width:0}.pv-t strong{display:block;font-size:12.5px;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pv-t .muted{font-size:11.5px}.pv-tag{font-size:10px;font-weight:800;color:#6830bf;text-transform:uppercase;letter-spacing:.5px}.pv-empty{display:block!important;color:#82798e;font-size:13px;padding:6px 0}
.savebar{position:sticky;bottom:0;background:#f6f5f9ee;backdrop-filter:blur(6px);padding:14px 0;display:flex;gap:10px;align-items:center;border-top:1px solid #e9e5ef;margin-top:6px;z-index:5}
.switch-line{display:flex;gap:10px;align-items:center;font-weight:600}.switch-line input{width:18px;height:18px;accent-color:#7131d8}
@media(max-width:1000px){.sched-layout{grid-template-columns:1fr}.pv{position:static}.new-body{grid-template-columns:1fr}.stats4{grid-template-columns:1fr 1fr}}
@media(max-width:700px){.f .two,.f .three,.modes{grid-template-columns:1fr}.sc{grid-template-columns:4px 1fr}.sc-act{grid-column:2;justify-content:flex-start}.hero{flex-direction:column}.hist{grid-template-columns:1fr auto}.hist time{grid-column:1/-1}}`;

const layout = (title: string, content: string) => adminify(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | DescontoBom Manager</title><style>${css}</style></head><body><header></header><main>${content}<script src="/canais.js" defer></script></main></body></html>`, 'channels');
const redirect = (to: string) => new Response(null, { status: 303, headers: { Location: to, 'Cache-Control': 'no-store' } });
const hue = (id: number) => (id * 67 + 260) % 360;
const color = (id: number) => `background:hsl(${hue(id)} 75% 95%);border-color:hsl(${hue(id)} 55% 52%)`;
const solid = (id: number) => `background:hsl(${hue(id)} 55% 52%)`;
const fmtDate = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(',', '');
const brl = (n: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
const slug = (x: string) => x.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]+/g, '');
const listJoin = (a: string[]) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1];
const flash = (key: string) => { const f = FLASH[key]; return f ? `<div class="flash ${f[0]}" role="status">${f[0] === 'ok' ? '✓' : '!'} ${esc(f[1])}</div>` : ''; };
const kindLabel = (k: string) => adapters[k]?.label || k;

function daysText(days: string) {
  const d = parseList(days).map(Number).sort();
  const k = d.join();
  if (d.length === 7) return 'Todos os dias';
  if (k === '1,2,3,4,5') return 'Segunda a sexta';
  if (k === '0,6') return 'Fins de semana';
  return d.map(x => DAYS[x]).join(', ');
}
function summary(s: Schedule) {
  const t = parseList(s.times);
  return `${s.item_count} oferta${s.item_count > 1 ? 's' : ''} por envio · ${daysText(s.days)} · ${t.length > 6 ? `${t.length} horários (${t[0]} a ${t[t.length - 1]})` : listJoin(t)}`;
}
function filterChips(s: Schedule, cats: Map<string, string>, stores: Map<number, string>) {
  const f: Filters = parseFilters(s.filters), c: string[] = [];
  if (s.mode === 'filtered') {
    for (const x of f.categories || []) c.push(cats.get(x) || x);
    for (const x of f.stores || []) c.push('🏬 ' + (stores.get(x) || 'Loja ' + x));
    for (const x of f.tags || []) c.push('#' + x);
    if (f.minPrice != null && f.maxPrice != null) c.push(`${brl(f.minPrice)} a ${brl(f.maxPrice)}`);
    else if (f.minPrice != null) c.push(`a partir de ${brl(f.minPrice)}`);
    else if (f.maxPrice != null) c.push(`até ${brl(f.maxPrice)}`);
    if (f.minDiscount != null) c.push(`≥ ${f.minDiscount}% off`);
    c.push(f.sort === 'discount' ? '↓ maior desconto' : f.sort === 'price' ? '↑ menor preço' : '⏱ mais recentes');
  }
  if (f.maxAgeHours != null) c.push(`ofertas de até ${f.maxAgeHours} h`);
  return c.map(x => `<span class="fchip">${esc(x)}</span>`).join('');
}

type Next = { off: number; t: string; dow: number };
function nextRun(s: { days: string; times: string }, now = new Date()): Next | null {
  const { dow, hhmm } = localParts(now), cur = minutes(hhmm);
  const days = new Set(parseList(s.days).map(Number)), times = parseList(s.times).filter(validTime).sort();
  for (let off = 0; off < 8; off++) {
    const d = (dow + off) % 7;
    if (!days.has(d)) continue;
    for (const t of times) if (off > 0 || minutes(t) > cur) return { off, t, dow: d };
  }
  return null;
}
const nextKey = (r: Next) => r.off * 1440 + minutes(r.t);
const earliest = (list: { days: string; times: string; enabled: number }[]) => list.filter(s => s.enabled).map(s => nextRun(s)).filter((x): x is Next => !!x).sort((a, b) => nextKey(a) - nextKey(b))[0] || null;
const runLabel = (r: Next | null) => !r ? '—' : `${r.off === 0 ? 'Hoje' : r.off === 1 ? 'Amanhã' : DAYS_LONG[r.dow]} às ${r.t}`;

async function catalogLists(env: Env) {
  const none = { results: [] as never[] };
  const [cats, stores, tags] = await Promise.all([
    env.CATALOG_DB.prepare('SELECT name,slug FROM categories WHERE deleted_at IS NULL ORDER BY name LIMIT 200').all<Named>().catch(() => none),
    env.CATALOG_DB.prepare('SELECT id,name FROM stores WHERE deleted_at IS NULL ORDER BY name LIMIT 200').all<StoreRow>().catch(() => none),
    env.CATALOG_DB.prepare('SELECT t.name,t.slug FROM catalog_tag_counts tc CROSS JOIN tags t ON t.id=tc.tag_id WHERE t.deleted_at IS NULL ORDER BY tc.total_products DESC,tc.tag_id LIMIT 150').all<Named>().catch(() => none),
  ]);
  return { cats: cats.results as Named[], stores: stores.results as StoreRow[], tags: tags.results as Named[] };
}

function newChannelForm(open: boolean) {
  const kinds = Object.values(adapters).map(a => `<option value="${a.kind}">${esc(a.label)}</option>`).join('');
  return `<details class="card new-ch"${open ? ' open' : ''}><summary>＋ Novo canal</summary><div class="new-body">
<form class="f" method="post" action="/canais"><div class="two block"><div><label class="lbl" for="kind">Tipo</label><select id="kind" name="kind">${kinds}</select></div><div><label class="lbl" for="name">Nome</label><input id="name" type="text" name="name" maxlength="80" required placeholder="Ex.: Canal principal"></div></div>
<div class="block"><label class="lbl" for="target">Destino</label><input id="target" type="text" name="target" maxlength="60" required placeholder="@meucanal ou -1001234567890"><div class="hint">O @ do canal público ou o ID numérico do chat.</div></div>
<div class="block"><label class="lbl" for="credential">Token do bot</label><input id="credential" type="password" name="credential" autocomplete="new-password" required placeholder="123456:ABC-DEF…"><div class="hint">Validado no Telegram ao salvar. Fica criptografado e não é exibido de novo.</div></div>
<button>Cadastrar canal</button></form>
<div><div class="pv-kicker">Como conectar o Telegram</div><ol class="steps"><li>No Telegram, fale com <b>@BotFather</b> e use <code>/newbot</code> para criar o bot. Copie o token.</li><li>Abra o canal → Administradores → adicione o bot com permissão de <b>publicar mensagens</b>.</li><li>Cadastre aqui o @ do canal e o token.</li><li>Na tela do canal, use <b>Enviar teste</b> para confirmar.</li></ol></div></div></details>`;
}

function listPage(channels: ChannelStats[], schedules: { channel_id: number; days: string; times: string; enabled: number }[], msg: string) {
  const cards = channels.map(c => {
    const next = c.enabled ? earliest(schedules.filter(s => s.channel_id === c.id)) : null;
    const last = c.last_status && c.last_at ? `<span class="pill ${c.last_status === 'error' ? 'pill-err' : c.last_status === 'sent' ? 'pill-on' : 'pill-off'}">${c.last_status === 'error' ? 'Erro' : c.last_status === 'sent' ? 'OK' : 'Sem oferta'}</span> <span class="muted" style="display:inline">${fmtDate(c.last_at)}</span>` : '<span class="muted" style="display:inline">Nenhum envio ainda</span>';
    return `<section class="card ch-card${c.enabled ? '' : ' is-off'}" data-scope><div class="ch-top"><span class="ch-ico">${PLANE}</span><div class="grow"><h2>${esc(c.name)}</h2><span class="muted">${esc(kindLabel(c.kind))} · ${esc(c.target)}</span></div><span data-state class="pill ${c.enabled ? 'pill-on' : 'pill-off'}">${c.enabled ? 'Ativo' : 'Pausado'}</span></div>
<div class="kv"><div><small>Próximo envio</small><b>${c.enabled ? runLabel(next) : 'Pausado'}</b></div><div><small>Enviadas · 7 dias</small><b>${c.sent7}</b></div><div><small>Agendamentos</small><b>${c.schedules}</b></div><div><small>Último envio</small><b style="font-size:12px">${last}</b></div></div>
<div class="ch-foot"><form class="js-toggle" method="post" action="/canais/${c.id}/toggle"><input type="hidden" name="enabled" value="${c.enabled ? 0 : 1}"><button class="switch ${c.enabled ? 'on' : ''}" aria-label="Ativar ou pausar ${esc(c.name)}" title="${c.enabled ? 'Pausar' : 'Ativar'}"><span></span></button></form><a class="primary-link" href="/canais/${c.id}">Abrir agenda →</a></div></section>`;
  }).join('');
  return layout('Canais', `<div class="page-heading"><div><div class="page-kicker">Distribuição</div><h1>Canais de envio</h1><p>Publique ofertas automaticamente em canais, com horários recorrentes.</p></div></div>${flash(msg)}
${channels.length ? `<div class="ch-grid">${cards}</div>` : `<section class="card empty"><span class="ch-ico">${PLANE}</span><h2>Nenhum canal ainda</h2><p>Cadastre seu primeiro canal do Telegram abaixo para começar a agendar envios.</p></section>`}
${newChannelForm(!channels.length)}`);
}

function week(schedules: Schedule[], chId: number) {
  const all = schedules.flatMap(s => parseList(s.days).map(Number).flatMap(d => parseList(s.times).filter(validTime).map(t => ({ d, t, m: minutes(t), s }))));
  let lo = 8, hi = 22;
  if (all.length) {
    const ms = all.map(e => e.m);
    lo = Math.max(0, Math.floor(Math.min(...ms) / 60) - 1);
    hi = Math.min(24, Math.ceil((Math.max(...ms) + 30) / 60) + 1);
    if (hi - lo < 8) { lo = Math.max(0, Math.min(lo, 16)); hi = lo + 8; }
  }
  const PX = 44, H = (hi - lo) * PX, now = localParts(new Date()), nowM = minutes(now.hhmm);
  const hours = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const cols = DAYS.map((_, d) => {
    // Divide a largura só entre horários que se sobrepõem (blocos de ~36 min), não no dia inteiro.
    const placed: (typeof all[number] & { l: number; n: number })[] = [];
    let lanes: number[] = [], cluster: typeof placed = [], clusterEnd = -1;
    const close = () => { for (const c of cluster) c.n = Math.max(1, lanes.length); cluster = []; lanes = []; };
    for (const e of all.filter(x => x.d === d).sort((a, b) => a.m - b.m)) {
      if (e.m >= clusterEnd) close();
      let l = lanes.findIndex(end => end <= e.m);
      if (l < 0) { l = lanes.length; lanes.push(0); }
      lanes[l] = e.m + 36; clusterEnd = Math.max(clusterEnd, e.m + 36);
      const item = { ...e, l, n: 1 }; placed.push(item); cluster.push(item);
    }
    close();
    const evs = placed.map(e => `<a class="wev${e.s.enabled ? '' : ' off'}" data-sid="${e.s.id}" style="top:${Math.round((e.m - lo * 60) / 60 * PX)}px;left:calc(${(e.l * 100 / e.n).toFixed(2)}% + 2px);width:calc(${(100 / e.n).toFixed(2)}% - 4px);${color(e.s.id)}" href="/canais/${chId}/agendamentos/${e.s.id}" title="${esc(`${DAYS_LONG[d]} ${e.t} · ${e.s.name}`)}"><b>${e.t}</b> ${esc(e.s.name)}</a>`).join('');
    const line = d === now.dow && nowM >= lo * 60 && nowM <= hi * 60 ? `<div class="now" style="top:${Math.round((nowM - lo * 60) / 60 * PX)}px" title="Agora (${now.hhmm})"></div>` : '';
    return `<div class="wcol${d === now.dow ? ' today' : ''}">${evs}${line}</div>`;
  });
  return `<div class="week-wrap"><div class="week" style="--px:${PX}px;grid-template-rows:auto ${H}px"><div class="wh"></div>${DAYS.map((n, d) => `<div class="wh${d === now.dow ? ' today' : ''}">${n}</div>`).join('')}<div class="axis">${hours.map(h => `<span style="top:${(h - lo) * PX}px">${String(h).padStart(2, '0')}h</span>`).join('')}</div>${cols.join('')}</div></div>`;
}

function detailPage(ch: Channel, schedules: Schedule[], logs: Log[], stats: { sent7: number; err7: number }, cats: Map<string, string>, stores: Map<number, string>, msg: string) {
  const next = ch.enabled ? earliest(schedules) : null;
  const nextSched = next ? schedules.find(s => { const r = s.enabled ? nextRun(s) : null; return r && nextKey(r) === nextKey(next); }) : undefined;
  const active = schedules.filter(s => s.enabled).length;
  const cards = schedules.map(s => `<article class="sc${s.enabled ? '' : ' is-off'}" data-scope data-sid="${s.id}"><span class="sc-bar" style="${solid(s.id)}"></span><div><h3>${esc(s.name)} <span class="pill pill-mode">${s.mode === 'latest' ? 'Mais recente' : 'Com filtros'}</span> <span data-state class="pill ${s.enabled ? 'pill-on' : 'pill-off'}">${s.enabled ? 'Ativo' : 'Pausado'}</span></h3>
<p class="sc-sum">${esc(summary(s))}</p><div class="fchips">${filterChips(s, cats, stores)}</div><div class="sc-next">Próximo: <b>${s.enabled && ch.enabled ? runLabel(nextRun(s)) : 'pausado'}</b></div></div>
<div class="sc-act"><form class="js-toggle" method="post" action="/canais/${ch.id}/agendamentos/${s.id}/toggle"><input type="hidden" name="enabled" value="${s.enabled ? 0 : 1}"><button class="switch ${s.enabled ? 'on' : ''}" aria-label="Ativar ou pausar ${esc(s.name)}" title="${s.enabled ? 'Pausar' : 'Ativar'}"><span></span></button></form>
<form method="post" action="/canais/${ch.id}/agendamentos/${s.id}/enviar"><button class="btn2" data-confirm="Confirmar envio?" title="Envia agora ao canal">Enviar agora</button></form><a class="button btn2" href="/canais/${ch.id}/agendamentos/${s.id}">Editar</a><a class="button btn-ghost" href="/canais/${ch.id}/agendamentos/${s.id}/excluir" aria-label="Excluir ${esc(s.name)}">Excluir</a></div></article>`).join('');
  const hist = logs.map(l => {
    const pill = l.status === 'sent' ? '<span class="pill pill-on">Enviado</span>' : l.status === 'error' ? '<span class="pill pill-err">Erro</span>' : '<span class="pill pill-off">Sem oferta</span>';
    const title = l.slug ? `<a href="${SITE}${encodeURIComponent(l.slug)}" target="_blank" rel="noopener">${esc(l.name || l.slug)}</a>` : `<strong>${esc(l.name || (l.status === 'skipped' ? 'Horário pulado' : 'Envio'))}</strong>`;
    return `<div class="hist"><time>${fmtDate(l.sent_at)}</time><div>${title}<span class="muted">${esc(l.schedule_name || 'Manual')}${l.detail ? ' · ' + esc(l.detail) : ''}</span></div>${pill}</div>`;
  }).join('');
  return layout(ch.name, `<a class="back-link" href="/canais">← Canais</a>
<div class="hero"><div class="hero-l"><span class="ch-ico">${PLANE}</span><div><div class="page-kicker">${esc(kindLabel(ch.kind))} · ${esc(ch.target)}</div><h1>${esc(ch.name)} <span class="pill ${ch.enabled ? 'pill-on' : 'pill-off'}">${ch.enabled ? 'Ativo' : 'Pausado'}</span></h1><p>Horários no fuso de Brasília. Uma oferta nunca é enviada duas vezes ao mesmo canal.</p></div></div>
<div style="display:flex;gap:8px;flex-wrap:wrap"><form method="post" action="/canais/${ch.id}/teste" style="margin:0"><button class="btn2" title="Envia uma mensagem curta ao canal">Enviar teste</button></form><a class="primary-link" href="/canais/${ch.id}/agendamentos/novo">＋ Novo agendamento</a></div></div>
${flash(msg)}
<div class="stats4"><div class="card"><small>Próximo envio</small><b>${ch.enabled ? runLabel(next) : 'Canal pausado'}</b>${nextSched ? `<span class="muted">${esc(nextSched.name)}</span>` : ''}</div><div class="card"><small>Enviadas · 7 dias</small><b>${stats.sent7}</b></div><div class="card"><small>Falhas · 7 dias</small><b class="${stats.err7 ? 'err' : ''}">${stats.err7}</b></div><div class="card"><small>Agendamentos ativos</small><b>${active} <span class="muted" style="display:inline;font-size:13px">de ${schedules.length}</span></b></div></div>
<section class="card sec"><div class="sec-h"><div><h2>Agenda da semana</h2><p class="muted">Cada bloco é um envio. Clique para editar.</p></div></div>${schedules.length ? week(schedules, ch.id) : `<div class="empty" style="padding:28px"><h2 style="font-size:16px">Nenhum horário na agenda</h2><p>Crie um agendamento para começar a enviar ofertas.</p><p style="margin-top:14px"><a class="primary-link" href="/canais/${ch.id}/agendamentos/novo">＋ Novo agendamento</a></p></div>`}</section>
${schedules.length ? `<section class="card sec"><div class="sec-h"><h2>Agendamentos</h2></div>${cards}</section>` : ''}
<section class="card sec"><div class="sec-h"><div><h2>Histórico</h2><p class="muted">Últimos 20 eventos deste canal.</p></div></div>${hist || '<p class="muted">Nada enviado ainda.</p>'}</section>
<details class="card sec cfg"><summary>Configurações do canal</summary><form class="f" method="post" action="/canais/${ch.id}/editar"><div class="two block"><div><label class="lbl" for="n">Nome</label><input id="n" type="text" name="name" value="${esc(ch.name)}" maxlength="80" required></div><div><label class="lbl" for="t">Destino</label><input id="t" type="text" name="target" value="${esc(ch.target)}" maxlength="60" required></div></div><div class="block"><label class="lbl" for="c">${esc(adapters[ch.kind]?.credentialLabel || 'Credencial')}</label><input id="c" type="password" name="credential" autocomplete="new-password" placeholder="Credencial cadastrada · deixe vazio para manter"></div><div style="display:flex;gap:8px;justify-content:space-between;flex-wrap:wrap"><button>Salvar</button><a class="button btn-ghost" href="/canais/${ch.id}/excluir">Excluir canal</a></div></form></details>`);
}

function scheduleForm(ch: Channel, s: Schedule | null, lists: { cats: Named[]; stores: StoreRow[]; tags: Named[] }) {
  const f: Filters = s ? parseFilters(s.filters) : { maxAgeHours: 48 };
  const days = new Set(s ? parseList(s.days).map(Number) : [1, 2, 3, 4, 5]);
  const mode = s?.mode || 'latest';
  const act = s ? `/canais/${ch.id}/agendamentos/${s.id}` : `/canais/${ch.id}/agendamentos`;
  const chips = (name: string, items: { v: string; label: string; on: boolean }[]) => items.map(i => `<label class="chip"><input type="checkbox" name="${name}" value="${esc(i.v)}"${i.on ? ' checked' : ''}><span>${esc(i.label)}</span></label>`).join('');
  return layout(s ? 'Editar agendamento' : 'Novo agendamento', `<a class="back-link" href="/canais/${ch.id}">← ${esc(ch.name)}</a><div class="page-kicker">Agendamento de envio · ${esc(ch.target)}</div><h1>${s ? esc(s.name) : 'Novo agendamento'}</h1><p>Defina quando enviar e quais ofertas escolher. A prévia atualiza enquanto você edita.</p>
<form id="sched-form" class="f" method="post" action="${act}" data-preview="/canais/${ch.id}/previa"><div class="sched-layout"><div>
<section class="card form-sec"><h2>Identificação</h2><p class="hint">Aparece na agenda e no histórico.</p><input id="name" type="text" name="name" maxlength="80" required value="${esc(s?.name || '')}" placeholder="Ex.: Ofertas do almoço" aria-label="Nome do agendamento"></section>
<section class="card form-sec"><h2>Quando enviar</h2><p class="hint">Repete toda semana, no fuso de Brasília.</p>
<div class="block"><label class="lbl">Dias da semana</label><div class="chips days" id="days">${DAYS.map((d, i) => `<label class="chip"><input type="checkbox" name="day" value="${i}"${days.has(i) ? ' checked' : ''}><span>${d}</span></label>`).join('')}</div><div class="mini"><button type="button" data-days="0,1,2,3,4,5,6">Todos os dias</button><button type="button" data-days="1,2,3,4,5">Segunda a sexta</button><button type="button" data-days="0,6">Fins de semana</button></div></div>
<div class="block"><label class="lbl" for="times">Horários</label><input id="times" type="text" name="times" required value="${esc(s ? parseList(s.times).join(', ') : '09:00, 12:00, 18:00')}" placeholder="09:00, 12:30, 18:00"><div id="time-editor" hidden><div class="tchips" id="time-chips"></div><div class="adder"><input id="time-new" type="time" aria-label="Novo horário"><button type="button" id="time-add" class="btn2">Adicionar</button></div><div class="mini"><button type="button" data-time="08:00">08:00</button><button type="button" data-time="12:00">12:00</button><button type="button" data-time="18:00">18:00</button><button type="button" data-time="20:00">20:00</button><button type="button" data-time="21:30">21:30</button></div></div><div class="hint">Até 24 horários por dia.</div></div>
<div style="max-width:220px"><label class="lbl" for="count">Ofertas por horário</label><input id="count" type="number" name="count" min="1" max="5" value="${s?.item_count || 1}"></div></section>
<section class="card form-sec"><h2>Quais ofertas</h2><p class="hint">Ofertas já enviadas a este canal são sempre ignoradas.</p>
<div class="modes"><label class="mode"><input type="radio" name="mode" value="latest"${mode === 'latest' ? ' checked' : ''}><b>Mais recente</b><small>A oferta publicada mais recentemente no site.</small></label><label class="mode"><input type="radio" name="mode" value="filtered"${mode === 'filtered' ? ' checked' : ''}><b>Com filtros</b><small>Escolha por categoria, loja, tag, preço e desconto.</small></label></div>
<div class="filters">
<div class="block"><label class="lbl">Categorias</label><div class="chips" data-search>${chips('category', lists.cats.map(c => ({ v: c.slug, label: c.name, on: !!f.categories?.includes(c.slug) }))) || '<span class="muted">Catálogo indisponível agora.</span>'}</div></div>
<div class="block"><label class="lbl">Lojas</label><div class="chips" data-search>${chips('store', lists.stores.map(c => ({ v: String(c.id), label: c.name, on: !!f.stores?.includes(c.id) })))}</div></div>
<div class="block"><label class="lbl" for="tags">Tags</label><input id="tags" type="text" name="tags" value="${esc((f.tags || []).join(', '))}" placeholder="notebook, ssd"><div id="tag-editor" hidden><div class="tchips" id="tag-chips"></div><div class="adder"><input id="tag-new" type="text" list="tag-list" placeholder="Digite e tecle Enter" aria-label="Nova tag"><button type="button" id="tag-add" class="btn2">Adicionar</button></div></div><datalist id="tag-list">${lists.tags.map(t => `<option value="${esc(t.slug)}">${esc(t.name)}</option>`).join('')}</datalist><div class="hint">Com várias tags, vale qualquer uma delas.</div></div>
<div class="three block"><div><label class="lbl" for="minp">Preço mínimo (R$)</label><input id="minp" type="number" name="min_price" min="0" step="0.01" value="${f.minPrice ?? ''}" placeholder="—"></div><div><label class="lbl" for="maxp">Preço máximo (R$)</label><input id="maxp" type="number" name="max_price" min="0" step="0.01" value="${f.maxPrice ?? ''}" placeholder="—"></div><div><label class="lbl" for="mind">Desconto mínimo (%)</label><input id="mind" type="number" name="min_discount" min="0" max="100" step="1" value="${f.minDiscount ?? ''}" placeholder="—"><div class="mini"><button type="button" data-set="mind" data-value="20">20%</button><button type="button" data-set="mind" data-value="30">30%</button><button type="button" data-set="mind" data-value="50">50%</button></div></div></div>
<div style="max-width:320px"><label class="lbl" for="sort">Prioridade</label><select id="sort" name="sort"><option value="recent"${f.sort !== 'discount' && f.sort !== 'price' ? ' selected' : ''}>Mais recentes primeiro</option><option value="discount"${f.sort === 'discount' ? ' selected' : ''}>Maior desconto primeiro</option><option value="price"${f.sort === 'price' ? ' selected' : ''}>Menor preço primeiro</option></select></div></div>
<div style="max-width:320px;margin-top:18px"><label class="lbl" for="age">Idade máxima da oferta (horas)</label><input id="age" type="number" name="max_age" min="1" max="720" value="${f.maxAgeHours ?? ''}" placeholder="Sem limite"><div class="hint">Sem oferta nova nesse período, o horário é pulado em vez de repetir oferta antiga.</div></div></section>
<div class="savebar"><button>${s ? 'Salvar alterações' : 'Criar agendamento'}</button><a class="button btn-ghost" href="/canais/${ch.id}">Cancelar</a><label class="switch-line" style="margin-left:auto"><input type="checkbox" name="enabled" value="1"${!s || s.enabled ? ' checked' : ''}> Ativo</label></div>
</div>
<aside class="pv"><div class="card pv-card"><div class="pv-kicker">Resumo</div><p class="pv-sum" id="summary">${s ? esc(summary(s)) : '—'}</p><div class="pv-next">Próximo envio: <b id="next-run">${s ? runLabel(nextRun(s)) : '—'}</b></div></div>
<div class="card pv-card"><div class="pv-kicker">Prévia no Telegram</div><div class="tg"><div class="tg-head">${esc(ch.name)}</div><div class="tg-bubble" id="tg-bubble"><div class="tg-empty">Carregando…</div></div><div class="tg-btn" id="tg-btn" hidden>Pegar Oferta</div></div><p class="hint">A frase de abertura varia a cada envio.</p></div>
<div class="card pv-card"><div class="pv-kicker">Próximas ofertas da fila</div><ol class="pv-list" id="pv-offers"></ol></div></aside>
</div></form>`);
}

const confirmPage = (title: string, text: string, action: string, back: string) => layout(title, `<a class="back-link" href="${back}">← Voltar</a><section class="card sec" style="max-width:560px"><h1 style="font-size:22px;margin-top:0">${esc(title)}</h1><p>${esc(text)}</p><form method="post" action="${action}" style="margin-top:20px;display:flex;gap:8px"><button class="danger">Excluir</button><a class="button btn-ghost" href="${back}">Cancelar</a></form></section>`);

type Criteria = { mode: 'latest' | 'filtered'; filters: Filters; count: number };
function parseCriteria(data: Src): Criteria | string {
  const count = Number(data.get('count') || 1);
  if (!Number.isInteger(count) || count < 1 || count > 5) return 'Ofertas por horário deve ser de 1 a 5.';
  const mode = String(data.get('mode')) === 'filtered' ? 'filtered' : 'latest';
  const num = (k: string) => { const v = String(data.get(k) ?? '').trim(); return v === '' ? undefined : Number(v); };
  const f: Filters = {};
  const age = num('max_age');
  if (age != null) { if (!Number.isFinite(age) || age < 1 || age > 720) return 'Idade máxima deve ser de 1 a 720 horas.'; f.maxAgeHours = age; }
  if (mode === 'filtered') {
    const cats = data.getAll('category').map(String); if (cats.length > 100 || !cats.every(c => /^[a-z0-9-]{1,100}$/.test(c))) return 'Categorias inválidas.'; if (cats.length) f.categories = cats;
    const stores = data.getAll('store').map(String); if (stores.length > 100 || !stores.every(c => /^[1-9]\d{0,9}$/.test(c))) return 'Lojas inválidas.'; if (stores.length) f.stores = stores.map(Number);
    const tags = [...new Set(parseList(String(data.get('tags') ?? '').replace(/;/g, ',')).map(slug).filter(x => x.length >= 2))];
    if (tags.length > 30 || tags.some(t => t.length > 100)) return 'Tags inválidas.'; if (tags.length) f.tags = tags;
    for (const [k, key, max] of [['min_price', 'minPrice', 1e7], ['max_price', 'maxPrice', 1e7], ['min_discount', 'minDiscount', 100]] as const) {
      const v = num(k);
      if (v != null) { if (!Number.isFinite(v) || v < 0 || v > max) return 'Confira os valores de preço e desconto.'; f[key] = v; }
    }
    if (f.minPrice != null && f.maxPrice != null && f.minPrice > f.maxPrice) return 'O preço mínimo não pode ser maior que o máximo.';
    const sort = String(data.get('sort') ?? 'recent'); if (sort === 'discount' || sort === 'price') f.sort = sort;
  }
  return { mode, filters: f, count };
}
function parseSchedule(data: Src): (Criteria & { name: string; days: string; times: string; enabled: number }) | string {
  const name = String(data.get('name') ?? '').trim();
  if (!name || name.length > 80) return 'Informe um nome de até 80 caracteres.';
  const days = [...new Set(data.getAll('day').map(String))].filter(d => /^[0-6]$/.test(d)).sort();
  if (!days.length) return 'Escolha ao menos um dia da semana.';
  const times = [...new Set(parseList(String(data.get('times') ?? '')).map(t => /^\d:\d\d$/.test(t) ? '0' + t : t))].sort();
  if (!times.length || times.length > 24 || !times.every(validTime)) return 'Informe horários válidos no formato HH:MM (ex.: 09:00, 18:30).';
  const c = parseCriteria(data);
  if (typeof c === 'string') return c;
  return { ...c, name, days: days.join(','), times: times.join(','), enabled: data.get('enabled') ? 1 : 0 };
}

export const channelsScript = String.raw`(() => {
 'use strict';
 const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
 const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
 const plain = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
 const brl = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
 const LONG = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
 let box;
 function toast(msg, kind) {
  if (!box) { box = el('div', 'toasts'); box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
  const t = el('div', 'toast' + (kind ? ' ' + kind : ''), msg); box.appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, kind === 'error' ? 5000 : 2200);
 }

 // Avisos somem sozinhos e o ?msg= sai da URL (recarregar não repete o aviso).
 const flash = $('.flash');
 if (flash) setTimeout(() => flash.classList.add('fade'), 6000);
 try { const u = new URL(location.href); if (u.searchParams.has('msg')) { u.searchParams.delete('msg'); history.replaceState(null, '', u.pathname + u.search); } } catch (e) {}

 // Interruptores de canal/agendamento salvam sem recarregar.
 document.addEventListener('submit', async e => {
  const f = e.target;
  if (!(f instanceof HTMLFormElement) || !f.classList.contains('js-toggle')) return;
  e.preventDefault();
  const b = $('.switch', f), h = $('input[name=enabled]', f);
  if (!b || !h || b.dataset.busy) return;
  const on = !b.classList.contains('on'); b.dataset.busy = '1';
  try {
   const r = await fetch(f.action, { method: 'POST', body: new FormData(f), credentials: 'same-origin', redirect: 'manual' });
   if (!(r.type === 'opaqueredirect' || r.ok)) throw new Error('HTTP ' + r.status);
   b.classList.toggle('on', on); h.value = on ? '0' : '1'; b.title = on ? 'Pausar' : 'Ativar';
   const scope = f.closest('[data-scope]');
   if (scope) {
    scope.classList.toggle('is-off', !on);
    const st = $('[data-state]', scope); if (st) { st.textContent = on ? 'Ativo' : 'Pausado'; st.className = 'pill ' + (on ? 'pill-on' : 'pill-off'); }
    const sid = scope.getAttribute('data-sid'); if (sid) $$('.wev[data-sid="' + sid + '"]').forEach(x => x.classList.toggle('off', !on));
   }
   toast(on ? 'Ativado.' : 'Pausado.');
  } catch (err) { toast('Não foi possível salvar. Tente de novo.', 'error'); }
  finally { delete b.dataset.busy; }
 });

 // Ações que publicam no canal pedem um segundo clique.
 document.addEventListener('click', e => {
  const b = e.target instanceof Element ? e.target.closest('[data-confirm]') : null;
  if (!b || b.dataset.armed) return;
  e.preventDefault(); e.stopPropagation();
  const old = b.textContent; b.dataset.armed = '1'; b.textContent = b.getAttribute('data-confirm'); b.classList.add('armed');
  setTimeout(() => { if (b.isConnected && b.classList.contains('armed')) { delete b.dataset.armed; b.textContent = old; b.classList.remove('armed'); } }, 4000);
 }, true);

 const form = $('#sched-form');
 if (!form) return;
 let dirty = false;
 addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

 $$('[data-days]').forEach(b => b.addEventListener('click', () => {
  const list = b.getAttribute('data-days').split(',').map(Number);
  $$('#days input').forEach(i => { i.checked = list.includes(Number(i.value)); });
  edited();
 }));

 // Horários como chips.
 const times = $('#times');
 let tlist = times.value.split(',').map(x => x.trim()).map(x => /^\d:\d\d$/.test(x) ? '0' + x : x).filter(x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x));
 times.type = 'hidden'; $('#time-editor').hidden = false;
 function drawTimes() {
  const c = $('#time-chips'); c.textContent = '';
  tlist = Array.from(new Set(tlist)).sort(); times.value = tlist.join(', ');
  if (!tlist.length) c.appendChild(el('span', 'muted', 'Nenhum horário. Adicione abaixo.'));
  tlist.forEach(t => {
   const chip = el('span', 'tchip'); chip.appendChild(el('span', null, t));
   const x = el('button', 'tx', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remover ' + t);
   x.addEventListener('click', () => { tlist = tlist.filter(v => v !== t); drawTimes(); edited(); });
   chip.appendChild(x); c.appendChild(chip);
  });
 }
 function addTime(v) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v || '')) return;
  if (tlist.includes(v)) { toast(v + ' já está na lista.'); return; }
  if (tlist.length >= 24) { toast('Máximo de 24 horários.', 'error'); return; }
  tlist.push(v); drawTimes(); edited();
 }
 const tNew = $('#time-new');
 $('#time-add').addEventListener('click', () => { addTime(tNew.value); tNew.value = ''; });
 tNew.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTime(tNew.value); tNew.value = ''; } });
 $$('[data-time]').forEach(b => b.addEventListener('click', () => addTime(b.getAttribute('data-time'))));

 // Tags como chips, com sugestões do catálogo.
 const tags = $('#tags');
 const slug = x => plain(x).trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]+/g, '');
 let glist = tags.value.split(',').map(slug).filter(x => x.length >= 2);
 tags.type = 'hidden'; $('#tag-editor').hidden = false;
 function drawTags() {
  const c = $('#tag-chips'); c.textContent = '';
  glist = Array.from(new Set(glist)); tags.value = glist.join(', ');
  if (!glist.length) c.appendChild(el('span', 'muted', 'Nenhuma tag.'));
  glist.forEach(t => {
   const chip = el('span', 'tchip'); chip.appendChild(el('span', null, '#' + t));
   const x = el('button', 'tx', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remover tag ' + t);
   x.addEventListener('click', () => { glist = glist.filter(v => v !== t); drawTags(); edited(); });
   chip.appendChild(x); c.appendChild(chip);
  });
 }
 const gNew = $('#tag-new');
 function addTags() { gNew.value.split(',').map(slug).filter(x => x.length >= 2).forEach(t => glist.push(t)); gNew.value = ''; drawTags(); edited(); }
 $('#tag-add').addEventListener('click', addTags);
 gNew.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTags(); } });

 form.addEventListener('submit', e => {
  if (gNew.value.trim()) addTags();
  if (!tlist.length) { e.preventDefault(); e.stopImmediatePropagation(); toast('Adicione ao menos um horário.', 'error'); tNew.focus(); return; }
  if (!$$('#days input:checked').length) { e.preventDefault(); e.stopImmediatePropagation(); toast('Escolha ao menos um dia.', 'error'); return; }
  dirty = false;
 }, true);

 // Busca dentro de listas grandes de chips (selecionados sempre visíveis).
 $$('.chips[data-search]').forEach(g => {
  const items = $$('.chip', g); if (items.length < 10) return;
  const i = el('input', 'chip-search'); i.type = 'search'; i.placeholder = 'Buscar…'; i.setAttribute('aria-label', 'Buscar'); i.setAttribute('data-skip', '1'); g.before(i);
  i.addEventListener('input', () => { const q = plain(i.value.trim()); items.forEach(c => { c.hidden = !!q && !plain(c.textContent).includes(q) && !$('input', c).checked; }); });
 });
 $$('[data-set]').forEach(b => b.addEventListener('click', () => { const t = document.getElementById(b.getAttribute('data-set')); t.value = b.getAttribute('data-value'); edited(); }));

 // Resumo, próximo envio e prévia.
 function nowParts() {
  const p = {}; new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
  return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), m: Number(p.hour) * 60 + Number(p.minute) };
 }
 const mins = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
 const days = () => $$('#days input:checked').map(i => Number(i.value)).sort();
 const join = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1];
 function daysText(d) {
  const k = d.join();
  if (d.length === 7) return 'todos os dias'; if (k === '1,2,3,4,5') return 'de segunda a sexta'; if (k === '0,6') return 'nos fins de semana'; if (!d.length) return 'em nenhum dia';
  return 'às ' + join(d.map(x => LONG[x].toLowerCase() + 's'));
 }
 function sentence() {
  const n = Math.max(1, Number($('#count').value) || 1), filtered = ($('input[name=mode]:checked') || {}).value === 'filtered';
  const what = n === 1 ? (filtered ? '1 oferta filtrada' : 'a oferta mais recente') : (n + (filtered ? ' ofertas filtradas' : ' ofertas mais recentes'));
  const when = tlist.length ? (tlist.length > 6 ? ', ' + tlist.length + ' vezes ao dia (' + tlist[0] + ' a ' + tlist[tlist.length - 1] + ')' : ', às ' + join(tlist)) : ', sem horário definido';
  return 'Envia ' + what + ' ' + daysText(days()) + when + '.';
 }
 function next() {
  if (!$('input[name=enabled]').checked) return 'Pausado';
  const d = new Set(days()); if (!d.size || !tlist.length) return '—';
  const n = nowParts();
  for (let off = 0; off < 8; off++) { const day = (n.dow + off) % 7; if (!d.has(day)) continue; for (const t of tlist) if (off > 0 || mins(t) > n.m) return (off === 0 ? 'Hoje' : off === 1 ? 'Amanhã' : LONG[day]) + ' às ' + t; }
  return '—';
 }
 let timer, seq = 0;
 function refresh() { $('#summary').textContent = sentence(); $('#next-run').textContent = next(); clearTimeout(timer); timer = setTimeout(load, 350); }
 function edited() { dirty = true; refresh(); }
 form.addEventListener('input', e => { const t = e.target; if (t === gNew || t === tNew || (t.getAttribute && t.getAttribute('data-skip'))) return; edited(); });
 async function load() {
  const my = ++seq, list = $('#pv-offers'); list.classList.add('loading');
  try {
   const r = await fetch(form.getAttribute('data-preview') + '?' + new URLSearchParams(new FormData(form)).toString(), { credentials: 'same-origin' });
   const j = await r.json(); if (my === seq) render(j);
  } catch (err) { if (my === seq) render({ error: 'Não foi possível carregar a prévia.' }); }
  finally { if (my === seq) list.classList.remove('loading'); }
 }
 function line(parts) { const p = el('p'); parts.forEach(x => p.appendChild(x[1] ? el('strong', null, x[0]) : document.createTextNode(x[0]))); return p; }
 function render(j) {
  const list = $('#pv-offers'), bubble = $('#tg-bubble'), btn = $('#tg-btn'); list.textContent = ''; bubble.textContent = ''; btn.hidden = true;
  if (j.error) { list.appendChild(el('li', 'pv-empty', j.error)); bubble.appendChild(el('div', 'tg-empty', j.error)); return; }
  const offers = j.offers || [], n = Math.max(1, Number($('#count').value) || 1);
  if (!offers.length) { list.appendChild(el('li', 'pv-empty', 'Nenhuma oferta disponível agora com estes critérios. Nesse caso o horário é pulado.')); bubble.appendChild(el('div', 'tg-empty', 'Nada para enviar agora.')); return; }
  offers.forEach((o, i) => {
   const li = el('li', i < n ? 'next' : '');
   const im = el('img'); im.alt = ''; im.loading = 'lazy'; if (o.picture) im.src = o.picture; li.appendChild(im);
   const t = el('div', 'pv-t'); t.title = o.name; t.appendChild(el('strong', null, o.name));
   t.appendChild(el('span', 'muted', brl(o.price) + (o.discount > 0 ? ' · -' + Math.round(o.discount * 100) + '%' : '') + (o.store_name ? ' · ' + o.store_name : '')));
   if (i < n) t.appendChild(el('div', 'pv-tag', 'Próximo envio'));
   li.appendChild(t); list.appendChild(li);
  });
  const o = offers[0];
  if (o.picture) { const im = el('img', 'tg-img'); im.alt = ''; im.src = o.picture; im.addEventListener('error', () => im.remove()); bubble.appendChild(im); }
  const c = el('div', 'tg-cap');
  c.appendChild(line([['Achamos ', 0], [o.name, 1], [' com um descontão imperdível! 🚀', 0]]));
  c.appendChild(line([['💰 Por ', 0], [brl(o.price), 1], [' 🤩', 0]]));
  if (o.full_price > o.price) { const p = el('p', null, '📉 De '); p.appendChild(el('s', null, brl(o.full_price))); if (o.discount > 0) p.appendChild(document.createTextNode(' · -' + Math.round(o.discount * 100) + '%')); c.appendChild(p); }
  if (o.store_name) c.appendChild(line([['🚀 Na ', 0], [o.store_name, 1]]));
  const lk = el('p'); lk.appendChild(document.createTextNode('Confira em 👉 ')); lk.appendChild(el('span', 'tg-link', 'descontobom.com/promocao/' + o.slug)); c.appendChild(lk);
  c.appendChild(el('p', 'muted', 'descontobom.com - Os melhores descontos, sempre primeiro aqui.'));
  bubble.appendChild(c);
  const now = nowParts(); bubble.appendChild(el('div', 'tg-time', String(Math.floor(now.m / 60)).padStart(2, '0') + ':' + String(now.m % 60).padStart(2, '0')));
  btn.hidden = false;
 }
 drawTimes(); drawTags(); refresh();
})();`;

export async function channels(request: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  const html = (body: string, status = 200) => new Response(body, { status, headers });
  const bad = (msg: string, back = '/canais') => html(layout('Dados inválidos', `<a class="back-link" href="${back}">← Voltar</a><section class="card sec" style="max-width:560px"><h1 style="font-size:22px;margin-top:0">Não foi possível salvar</h1><p>${esc(msg)}</p><p style="margin-top:16px"><a class="button" href="${back}">Voltar e corrigir</a></p></section>`), 400);
  if (method === 'POST' && request.headers.get('Origin') !== url.origin) return new Response('Origem inválida', { status: 403, headers });
  const msg = url.searchParams.get('msg') || '';
  const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();

  if (path === '/canais' && method === 'GET') {
    const [rows, scheds] = await Promise.all([
      env.DB.prepare("SELECT c.*,(SELECT COUNT(*) FROM send_schedules s WHERE s.channel_id=c.id) AS schedules,(SELECT COUNT(*) FROM send_log l WHERE l.channel_id=c.id AND l.status='sent' AND l.product_id IS NOT NULL AND l.sent_at>=?) AS sent7,(SELECT status FROM send_log l WHERE l.channel_id=c.id ORDER BY l.id DESC LIMIT 1) AS last_status,(SELECT sent_at FROM send_log l WHERE l.channel_id=c.id ORDER BY l.id DESC LIMIT 1) AS last_at FROM channels c ORDER BY c.id").bind(weekAgo).all<ChannelStats>(),
      env.DB.prepare('SELECT channel_id,days,times,enabled FROM send_schedules WHERE enabled=1').all<{ channel_id: number; days: string; times: string; enabled: number }>(),
    ]);
    return html(listPage(rows.results, scheds.results, msg));
  }
  if (path === '/canais' && method === 'POST') {
    const d = await request.formData(); const kind = String(d.get('kind') || ''), name = String(d.get('name') || '').trim(), target = String(d.get('target') || '').trim(), token = String(d.get('credential') || '').trim();
    const adapter = adapters[kind];
    if (!adapter) return bad('Tipo de canal inválido.');
    if (!name || name.length > 80) return bad('Informe um nome de até 80 caracteres.');
    const tErr = adapter.validateTarget(target); if (tErr) return bad(tErr);
    if (!token || token.length > 500) return bad('Informe a credencial do canal.');
    if (!env.SETTINGS_ENCRYPTION_KEY) return html('Chave de criptografia não configurada. Nada foi salvo.', 503);
    const v = await adapter.verify(token); if (!v.ok) return bad('O Telegram recusou o token: ' + (v.error || 'erro desconhecido'));
    const r = await env.DB.prepare('INSERT INTO channels(kind,name,target,credential,enabled,created_at) VALUES(?,?,?,?,1,?)').bind(kind, name, target, await encrypt(token, env.SETTINGS_ENCRYPTION_KEY), new Date().toISOString()).run();
    return redirect(`/canais/${r.meta.last_row_id}?msg=criado`);
  }

  const m = path.match(/^\/canais\/(\d+)(?:\/(toggle|teste|editar|excluir|previa|agendamentos)(?:\/(novo|\d+)(?:\/(toggle|enviar|excluir))?)?)?$/);
  if (!m) return new Response('Não encontrado', { status: 404, headers });
  const id = Number(m[1]), action = m[2], sub = m[3], subAction = m[4];
  const ch = await env.DB.prepare('SELECT * FROM channels WHERE id=?').bind(id).first<Channel>();
  if (!ch) return new Response('Canal não encontrado', { status: 404, headers });
  const back = `/canais/${id}`;

  if (!action && method === 'GET') {
    const [schedules, logs, stats, lists] = await Promise.all([
      env.DB.prepare('SELECT * FROM send_schedules WHERE channel_id=? ORDER BY enabled DESC,id').bind(id).all<Schedule>(),
      env.DB.prepare('SELECT l.id,l.schedule_id,l.name,l.slug,l.status,l.detail,l.sent_at,s.name AS schedule_name FROM send_log l LEFT JOIN send_schedules s ON s.id=l.schedule_id WHERE l.channel_id=? ORDER BY l.id DESC LIMIT 20').bind(id).all<Log>(),
      env.DB.prepare("SELECT SUM(status='sent' AND product_id IS NOT NULL) AS sent7,SUM(status='error') AS err7 FROM send_log WHERE channel_id=? AND sent_at>=?").bind(id, weekAgo).first<{ sent7: number | null; err7: number | null }>(),
      catalogLists(env),
    ]);
    return html(detailPage(ch, schedules.results, logs.results, { sent7: stats?.sent7 || 0, err7: stats?.err7 || 0 }, new Map(lists.cats.map(c => [c.slug, c.name])), new Map(lists.stores.map(s => [s.id, s.name])), msg));
  }
  if (action === 'previa' && method === 'GET') {
    const json = (body: unknown) => Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
    const c = parseCriteria(url.searchParams);
    if (typeof c === 'string') return json({ error: c });
    try {
      const offers = await pickOffers(env, id, { mode: c.mode, filters: JSON.stringify(c.filters), item_count: Math.max(4, c.count) });
      return json({ offers });
    } catch (e) { console.error('Preview failed', e); return json({ error: 'Catálogo indisponível agora.' }); }
  }
  if (action === 'toggle' && method === 'POST') {
    const e = (await request.formData()).get('enabled'); if (e !== '0' && e !== '1') return bad('Dados inválidos.');
    await env.DB.prepare('UPDATE channels SET enabled=? WHERE id=?').bind(Number(e), id).run(); return redirect('/canais');
  }
  if (action === 'teste' && method === 'POST') {
    const adapter = adapters[ch.kind]; let r: { ok: boolean; error?: string };
    try { r = await adapter.test(ch.target, await credentialOf(env, ch)); } catch (e) { r = { ok: false, error: (e as Error).message }; }
    await env.DB.prepare('INSERT INTO send_log(schedule_id,channel_id,name,status,detail,sent_at) VALUES(NULL,?,?,?,?,?)').bind(id, 'Teste de conexão', r.ok ? 'sent' : 'error', (r.error || '').slice(0, 300), new Date().toISOString()).run();
    return redirect(`${back}?msg=${r.ok ? 'teste_ok' : 'teste_erro'}`);
  }
  if (action === 'editar' && method === 'POST') {
    const d = await request.formData(); const name = String(d.get('name') || '').trim(), target = String(d.get('target') || '').trim(), token = String(d.get('credential') || '').trim();
    const tErr = adapters[ch.kind]?.validateTarget(target); if (!name || name.length > 80) return bad('Informe um nome de até 80 caracteres.', back); if (tErr) return bad(tErr, back);
    if (token) {
      if (!env.SETTINGS_ENCRYPTION_KEY) return html('Chave de criptografia não configurada. Nada foi salvo.', 503);
      const v = await adapters[ch.kind].verify(token); if (!v.ok) return bad('Token recusado: ' + (v.error || 'erro desconhecido'), back);
      await env.DB.prepare('UPDATE channels SET name=?,target=?,credential=? WHERE id=?').bind(name, target, await encrypt(token, env.SETTINGS_ENCRYPTION_KEY), id).run();
    } else await env.DB.prepare('UPDATE channels SET name=?,target=? WHERE id=?').bind(name, target, id).run();
    return redirect(`${back}?msg=salvo`);
  }
  if (action === 'excluir') {
    if (method === 'GET') return html(confirmPage('Excluir canal?', `O canal ${ch.name}, seus agendamentos e o histórico de envios serão apagados. Isso não pode ser desfeito.`, `${back}/excluir`, back));
    await env.DB.batch([env.DB.prepare('DELETE FROM schedule_runs WHERE schedule_id IN (SELECT id FROM send_schedules WHERE channel_id=?)').bind(id), env.DB.prepare('DELETE FROM send_log WHERE channel_id=?').bind(id), env.DB.prepare('DELETE FROM send_schedules WHERE channel_id=?').bind(id), env.DB.prepare('DELETE FROM channels WHERE id=?').bind(id)]);
    return redirect('/canais?msg=removido');
  }

  if (action === 'agendamentos') {
    if (!sub && method === 'POST') {
      const p = parseSchedule(await request.formData()); if (typeof p === 'string') return bad(p, `${back}/agendamentos/novo`);
      await env.DB.prepare('INSERT INTO send_schedules(channel_id,name,days,times,mode,filters,item_count,enabled,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id, p.name, p.days, p.times, p.mode, JSON.stringify(p.filters), p.count, p.enabled, new Date().toISOString()).run();
      return redirect(`${back}?msg=agendado`);
    }
    if (sub === 'novo' && method === 'GET') return html(scheduleForm(ch, null, await catalogLists(env)));
    const sid = Number(sub);
    const s = await env.DB.prepare('SELECT * FROM send_schedules WHERE id=? AND channel_id=?').bind(sid, id).first<Schedule>();
    if (!s) return new Response('Agendamento não encontrado', { status: 404, headers });
    if (!subAction && method === 'GET') return html(scheduleForm(ch, s, await catalogLists(env)));
    if (!subAction && method === 'POST') {
      const p = parseSchedule(await request.formData()); if (typeof p === 'string') return bad(p, `${back}/agendamentos/${sid}`);
      await env.DB.prepare('UPDATE send_schedules SET name=?,days=?,times=?,mode=?,filters=?,item_count=?,enabled=? WHERE id=?').bind(p.name, p.days, p.times, p.mode, JSON.stringify(p.filters), p.count, p.enabled, sid).run();
      return redirect(`${back}?msg=agendado`);
    }
    if (subAction === 'toggle' && method === 'POST') {
      const e = (await request.formData()).get('enabled'); if (e !== '0' && e !== '1') return bad('Dados inválidos.', back);
      await env.DB.prepare('UPDATE send_schedules SET enabled=? WHERE id=?').bind(Number(e), sid).run(); return redirect(back);
    }
    if (subAction === 'enviar' && method === 'POST') {
      const r = await runSchedule(env, s, ch);
      return redirect(`${back}?msg=${r.sent ? 'enviado' : r.message.startsWith('Nenhuma oferta') ? 'vazio' : 'falhou'}`);
    }
    if (subAction === 'excluir') {
      if (method === 'GET') return html(confirmPage('Excluir agendamento?', `O agendamento ${s.name} deixará de enviar ofertas. O histórico é mantido.`, `${back}/agendamentos/${sid}/excluir`, back));
      await env.DB.batch([env.DB.prepare('DELETE FROM schedule_runs WHERE schedule_id=?').bind(sid), env.DB.prepare('DELETE FROM send_schedules WHERE id=?').bind(sid)]);
      return redirect(`${back}?msg=removido`);
    }
  }
  return new Response('Método não permitido', { status: 405, headers });
}
