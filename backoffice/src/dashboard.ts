// Painel da página inicial: ofertas publicadas por loja nos últimos 7 dias (fuso de São Paulo).
// Tudo é renderizado no servidor (SVG + CSS): o CSP do backoffice não permite scripts inline.
interface Env { CATALOG_DB: D1Database }
type Row = { d: string; s: string; c: number };

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
// Categóricas na ordem fixa da paleta de referência (modo claro). Passam o validador na lista de pares adjacentes.
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const OTHER = '#8a8394';
const WEEKDAY = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const DAYS = 7;
const BRT_OFFSET_MS = 3 * 3600_000;

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const nice = (max: number) => {
  if (max <= 4) return { top: 4, step: 1 };
  const raw = max / 4, pow = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / pow;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  return { top: Math.ceil(max / step) * step, step };
};
const fmt = (n: number) => n.toLocaleString('pt-BR');

export async function publicationsDashboard(env: Env): Promise<string> {
  const todayBrt = Date.now() - BRT_OFFSET_MS;
  const days = Array.from({ length: DAYS }, (_, i) => ymd(todayBrt - (DAYS - 1 - i) * 86400_000));
  const { results } = await env.CATALOG_DB.prepare(
    `SELECT date(publish_on,'-3 hours') AS d, COALESCE(NULLIF(store_name,''),'Sem loja') AS s, COUNT(*) AS c
     FROM publishings WHERE publish_on >= ? GROUP BY d, s`
  ).bind(days[0]).all<Row>();

  const byStore = new Map<string, number[]>();
  for (const r of results) {
    const i = days.indexOf(r.d);
    if (i < 0) continue;
    if (!byStore.has(r.s)) byStore.set(r.s, Array(DAYS).fill(0));
    byStore.get(r.s)![i] += r.c;
  }
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const ranked = [...byStore.entries()].sort((a, b) => sum(b[1]) - sum(a[1]) || a[0].localeCompare(b[0], 'pt-BR'));
  const shown = ranked.slice(0, SERIES.length);
  const rest = ranked.slice(SERIES.length);
  const lines = shown.map(([name, values], i) => ({ name, values, color: SERIES[i] }));
  if (rest.length) lines.push({ name: `Outras (${rest.length})`, values: days.map((_, i) => rest.reduce((t, [, v]) => t + v[i], 0)), color: OTHER });
  const total = days.map((_, i) => ranked.reduce((t, [, v]) => t + v[i], 0));

  // --- Números grandes: hoje, total e por loja ---
  const today = DAYS - 1;
  const big = `<div class="bn-grid"><div class="stat bn-total"><small>Publicadas hoje</small><div class="bn-metrics"><strong>${fmt(total[today])}</strong><span class="bn-week">${fmt(sum(total))} em ${DAYS} dias</span></div></div>${ranked.map(([name, v], i) => {
    const color = i < SERIES.length ? SERIES[i] : OTHER;
    return `<div class="stat"><small><i class="dot" style="background:${color}"></i><span class="bn-name">${esc(name)}</span></small><div class="bn-metrics"><strong>${fmt(v[today])}</strong><span class="bn-week">${fmt(sum(v))} em ${DAYS} dias</span></div></div>`;
  }).join('')}</div>`;

  // --- Gráfico em linha (SVG) ---
  const W = 760, H = 300, L = 46, R = 18, T = 18, B = 34;
  const pw = W - L - R, ph = H - T - B;
  // A escala acompanha a maior loja (o total vive nos números grandes e na dica), para as linhas das lojas ficarem legíveis.
  const { top, step } = nice(Math.max(1, ...lines.flatMap(l => l.values)));
  const x = (i: number) => L + (pw * i) / (DAYS - 1);
  const y = (v: number) => T + ph - (ph * v) / top;
  const grid = Array.from({ length: Math.floor(top / step) + 1 }, (_, k) => k * step).map(v =>
    `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 8}" y="${y(v) + 4}" class="ax" text-anchor="end">${fmt(v)}</text>`).join('');
  const label = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const xlabels = days.map((d, i) => `<text x="${x(i)}" y="${H - 12}" class="ax" text-anchor="middle">${label(d)}</text>`).join('');
  const path = (v: number[]) => v.map((n, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(n).toFixed(1)}`).join(' ');
  const all = lines.map(l => ({ ...l, total: false }));
  const paths = all.filter(l => sum(l.values) > 0).map(l =>
    `<path d="${path(l.values)}" fill="none" stroke="${l.color}" stroke-width="${l.total ? 2.5 : 2}" stroke-linejoin="round" stroke-linecap="round"${l.total ? ' stroke-dasharray="6 4"' : ''}/>`).join('');
  const colW = pw / (DAYS - 1);
  const cols = days.map((d, i) => {
    const tipLines = [{ name: 'Total', n: total[i], color: '#211a34' }, ...lines.map(l => ({ name: l.name, n: l.values[i], color: l.color })).filter(l => l.n > 0)];
    const tw = 188, th = 40 + tipLines.length * 18;
    const tx = i > DAYS / 2 ? x(i) - tw - 12 : x(i) + 12, ty = Math.max(4, Math.min(T + 6, H - th - 4));
    const dots = lines.filter(l => l.values[i] > 0).map(l => `<circle cx="${x(i)}" cy="${y(l.values[i])}" r="4.5" fill="${l.color}" class="ring"/>`).join('');
    const tip = `<rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="8" class="tip"/><text x="${tx + 12}" y="${ty + 22}" class="tt">${WEEKDAY[new Date(d + 'T12:00:00Z').getUTCDay()]}, ${label(d)}</text>` + tipLines.map((l, k) =>
      `<circle cx="${tx + 16}" cy="${ty + 40 + k * 18}" r="4" fill="${l.color}"/><text x="${tx + 28}" y="${ty + 44 + k * 18}" class="tl">${esc(l.name.length > 20 ? l.name.slice(0, 19) + '…' : l.name)}</text><text x="${tx + tw - 12}" y="${ty + 44 + k * 18}" class="tl tv" text-anchor="end">${fmt(l.n)}</text>`).join('');
    return `<g class="col"><rect x="${x(i) - colW / 2}" y="${T}" width="${colW}" height="${ph}" fill="transparent"/><g class="hv"><line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${T + ph}" class="cross"/>${dots}${tip}</g></g>`;
  }).join('');
  const wdLabels = days.map((d, i) => `<text x="${x(i)}" y="${H - 1}" class="ax wd" text-anchor="middle">${WEEKDAY[new Date(d + 'T12:00:00Z').getUTCDay()]}</text>`).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ofertas publicadas por loja nos últimos ${DAYS} dias" class="line-chart">${grid}${xlabels}${wdLabels}${paths}${cols}</svg>`;

  const legend = lines.filter(l => sum(l.values) > 0).map(l =>
    `<span class="lg"><i class="dot" style="background:${l.color}"></i>${esc(l.name)}</span>`).join('');
  const table = `<details class="dash-table"><summary>Ver como tabela</summary><div class="tbl-wrap"><table><thead><tr><th>Loja</th>${days.map(d => `<th>${label(d)}</th>`).join('')}<th>Total</th></tr></thead><tbody>${ranked.map(([n, v]) => `<tr><th>${esc(n)}</th>${v.map(c => `<td>${fmt(c)}</td>`).join('')}<td><strong>${fmt(sum(v))}</strong></td></tr>`).join('')}<tr class="sum"><th>Total</th>${total.map(c => `<td>${fmt(c)}</td>`).join('')}<td><strong>${fmt(sum(total))}</strong></td></tr></tbody></table></div></details>`;

  const empty = sum(total) === 0 ? '<p class="muted">Nenhuma oferta publicada nos últimos 7 dias.</p>' : '';
  return `${css}${big}<section class="panel dash"><h2>Ofertas publicadas por loja</h2><p class="sub">Últimos ${DAYS} dias · horário de Brasília · passe o mouse sobre o gráfico para ver cada dia.</p>${empty}<div class="legend">${legend}</div>${svg}${table}</section>`;
}

const css = `<style>
.bn-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:9px;margin-bottom:20px}
.bn-grid .stat{grid-column:auto!important;min-width:0;padding:12px 14px}
.bn-grid .stat small{display:flex;align-items:center;gap:6px;min-width:0;font-size:12px;line-height:1.25}
.bn-grid .bn-name{min-width:0;overflow-wrap:anywhere}
.bn-metrics{display:flex;align-items:baseline;justify-content:space-between;gap:5px;margin-top:7px}
.bn-grid .bn-metrics strong{font-size:23px;line-height:1.1;margin:0;letter-spacing:-.5px}
.bn-grid .bn-week{font-size:11px;line-height:1.2;color:#82798e;text-align:right}
.bn-total{background:linear-gradient(135deg,#6f31d7,#8d52ea);border-color:#6f31d7}
.bn-grid .bn-total small,.bn-grid .bn-total .bn-week{color:#eee5ff}.bn-grid .bn-total strong{color:#fff}
@media(max-width:700px){.bn-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin-bottom:16px}.bn-grid .stat{padding:9px 8px}.bn-grid .stat small{font-size:10.5px;gap:4px}.bn-grid .dot{width:8px;height:8px}.bn-grid .bn-metrics strong{font-size:20px}.bn-grid .bn-week{font-size:10px}}
@media(max-width:350px){.bn-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;flex:none}
.dash{margin-bottom:26px}
.legend{display:flex;flex-wrap:wrap;gap:6px 18px;margin:0 0 10px;font-size:13px;color:#4d4560}
.lg{display:inline-flex;align-items:center;gap:7px}
.line-chart{width:100%;height:auto;display:block;overflow:visible}
.line-chart .g{stroke:#ece8f2;stroke-width:1}
.line-chart .ax{font-size:11.5px;fill:#82798e}.line-chart .wd{font-size:10px;fill:#a8a0b3}
.line-chart .cross{stroke:#c9c1d6;stroke-width:1;stroke-dasharray:3 3}
.line-chart .ring{stroke:#fff;stroke-width:2}
.line-chart .hv{opacity:0;pointer-events:none;transition:opacity .12s}
.line-chart .col:hover .hv{opacity:1}
.line-chart .tip{fill:#fff;stroke:#e1dbe9;filter:drop-shadow(0 4px 12px #2411391f)}
.line-chart .tt{font-size:12px;font-weight:700;fill:#211a34}.line-chart .tl{font-size:12px;fill:#4d4560}.line-chart .tv{font-weight:700;fill:#211a34}
.dash-table{margin-top:14px;font-size:13px}.dash-table summary{cursor:pointer;color:#6828bc;font-weight:600}
.tbl-wrap{overflow-x:auto;margin-top:10px}.dash-table table{border-collapse:collapse;width:100%}
.dash-table th,.dash-table td{padding:7px 10px;text-align:right;border-top:1px solid #f0edf3;white-space:nowrap}.dash-table th:first-child{text-align:left}
.dash-table thead th{color:#82798e;font-weight:600;border-top:0}.dash-table .sum th,.dash-table .sum td{border-top:2px solid #e1dbe9}
</style>`;
