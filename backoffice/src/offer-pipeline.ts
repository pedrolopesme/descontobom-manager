// Fila de produtos da fonte "Extensão Navegador" processada aqui mesmo no Worker (sem depender de uma Spider conectada):
// visão computacional (OpenRouter) lê o print já capturado, classifica e escreve a descrição/SEO (reaproveitando os
// mesmos prompts de classify.ts/Editor.kt) e publica via POST {siteUrl}/api/promotions — a mesma API que a Spider usa.
// Mantém os prompts e o contrato em sincronia com VisionCrawler.kt, Editor.kt e Publisher.kt da Spider.
import { decrypt } from './crypto.ts';
import { post, chat, decisions, buildBase, DESCRIPTION_PROMPT, type Category } from './classify.ts';
import { firebaseConfig, uploadBytesToFirebase, detectImageType } from './upload.ts';
import { credentialKey } from './store-credentials.ts';

interface Env { DB: D1Database; CATALOG_DB: D1Database; DISCOUNT_UPLOADS?: R2Bucket; SETTINGS_ENCRYPTION_KEY?: string }

const BATCH_PER_TICK = 2; // itens processados por minuto (cada um chama várias LLMs; mantém o custo e a duração previsíveis)
const LEASE_MS = 10 * 60_000; // teto de uma preparação; se o Worker cair no meio, outro tick reassume depois disso

// ---- tags --------------------------------------------------------------------------------------------------------

export type Tag = { name: string; slug: string };
const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{Mn}+/gu, '').replace(/ /g, '-').replace(/[^a-z0-9-]+/g, '');

/** Regras que dependem só do preço (iguais a Tagging.static, valem para qualquer loja). */
export function staticTags(fullPrice: number, discountedPrice: number): Tag[] {
  const tags: Tag[] = [];
  if (fullPrice > 0 && discountedPrice > 0 && discountedPrice <= fullPrice * 0.5 + 0.005) tags.push({ name: '50 Porcento OFF', slug: '50-porcento-off' });
  if (discountedPrice >= 0.01 && discountedPrice <= 20) tags.push({ name: 'Achadinhos', slug: 'achadinhos' });
  return tags;
}

/** Une as listas sem repetir slug, com teto (igual a Tagging.merge). */
export function mergeTags(...lists: Tag[][]): Tag[] {
  const seen = new Set<string>(), out: Tag[] = [];
  for (const list of lists) for (const tag of list) if (!seen.has(tag.slug)) { seen.add(tag.slug); out.push(tag); }
  return out.slice(0, 8);
}

// ---- preço --------------------------------------------------------------------------------------------------------

/** Trava contra leitura errada de preço (preço por unidade etc.): igual a priceLooksValid em Pipeline.kt. */
export function priceLooksValid(fullPrice: number, discountedPrice: number): boolean {
  if (discountedPrice < 1) return false;
  return !(fullPrice > discountedPrice && discountedPrice < fullPrice * 0.05);
}

// ---- loja ---------------------------------------------------------------------------------------------------------

export type CatalogStore = { id: number; name: string; domain: string };
const canonicalHost = (h: string) => h.toLowerCase().replace(/^www\./, '');

/** Mesma lógica fuzzy de Publisher.kt::storeFor (também casa variantes como mercadolivre.com.br x mercadolivre.com). */
export function matchStore(stores: CatalogStore[], host: string): CatalogStore | null {
  const d = canonicalHost(host);
  return stores.find(s => { const sd = canonicalHost(s.domain); return !!sd && (d.endsWith(sd) || d.startsWith(sd + '.') || sd.includes(d) || ('.' + d + '.').includes('.' + sd + '.')); }) || null;
}

// ---- identificador/slug (mesmo algoritmo do Publisher, para a mesma oferta reaproveitar o mesmo registro) ---------

function fnv1a(text: string): string {
  let h = 0x811c9dc5 | 0;
  for (const byte of new TextEncoder().encode(text)) { h ^= byte; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}
const truncate = (s: string, max: number) => s.length <= max ? s : s.slice(0, max) + '...';
export function offerSlug(name: string, storeName: string): { id: string; slug: string } {
  const id = fnv1a(`${name}-${storeName}`);
  return { id, slug: slugify(`${truncate(name, 80)}-${id}`) };
}

// ---- visão: screenshot -> dados do produto -------------------------------------------------------------------------

/** Versão de um só print (a extensão já cola a página inteira num print; sem "screen 1/2/3" do Vision Crawler). */
const VISION_PROMPT = `
Você recebe o print de uma página de produto de uma loja brasileira (pode ser a página inteira, colada verticalmente). Extraia tudo o que for visível e devolva SOMENTE um objeto JSON, sem texto fora dele.

Regras:
- Use só o que está visível no print. Não invente. Campo desconhecido = null.
- Números com ponto decimal e sem símbolo de moeda (R$ 1.234,56 -> 1234.56).
- "price_current" é o preço total que o comprador paga pelo produto na condição mais simples e destacada. NUNCA use preço por unidade ou medida (ex.: "R$ 0,03 / ml", "/ kg", "/ unidade"), valor de parcela nem preço de assinatura recorrente.
- Se a página não for de produto (captcha, login, erro, página inicial), use is_product_page=false e explique em page_issues.

Formato:
{
  "is_product_page": true,
  "page_issues": null,
  "name": "título completo do produto",
  "price_current": 0.0,
  "price_original": null,
  "coupon": {"required": false, "code": null, "description": null},
  "rating": null,
  "rating_count": null,
  "description": "descrição longa visível",
  "tags": ["Tag", "Tag"]
}

coupon: só se a página mostra um cupom de desconto (selo "Cupom", "Aplicar cupom", código ou "R$ X OFF com cupom").
description: copie o texto da descrição do produto que estiver visível, sem resumir e sem inventar.
tags: de 0 a 5 tags em português para ajudar a busca do site: relevantes, genéricas e abrangentes (ex.: "Fritadeira", "Eletroportátil"). Só use tags com alto grau de certeza; no singular, com a primeira letra de cada palavra maiúscula.
`.trim();

export type VisionProduct = { isProductPage: boolean; pageIssues: string | null; name: string; priceCurrent: number; priceOriginal: number | null; rating: number; ratingCount: number; coupon: string; description: string; tags: Tag[] };

/** Mesmo contrato de VisionCrawler.kt::toProduct, adaptado ao formato de um só print. `declaredPrice` é o preço que
 * a loja publica no JSON-LD da página: vale quando o print não mostra preço nenhum — acontece quando o bloco de
 * preço não entra na captura (KaBuM no Firefox for Android: tudo em volta aparece, só os valores saem em branco),
 * e sem isso o item falhava inteiro com "Sem nome ou preço reconhecíveis no print". */
export function parseVisionProduct(raw: unknown, declaredPrice: number | null = null): VisionProduct | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const isProductPage = ('is_product_page' in raw ? raw.is_product_page : true) !== false;
  const nameRaw = 'name' in raw ? raw.name : undefined;
  const name = typeof nameRaw === 'string' ? nameRaw.trim() : '';
  const priceRaw = 'price_current' in raw ? raw.price_current : undefined;
  const priceRead = typeof priceRaw === 'number' && Number.isFinite(priceRaw) ? priceRaw : null;
  const price = priceRead == null ? declaredPrice : reconcilePrice(priceRead, declaredPrice);
  if (!isProductPage || !name || price == null) return null;
  // "De" lido no print só vale se o "por" também veio de lá: quando o preço foi substituído pelo declarado, o par
  // da visão veio de outro trecho da tela (ex.: o total de um combo) e manter o "de" inventaria um desconto.
  const fullRaw = priceRead === price ? ('price_original' in raw ? raw.price_original : undefined) : undefined;
  const full = typeof fullRaw === 'number' && Number.isFinite(fullRaw) ? fullRaw : null;
  const couponRaw = 'coupon' in raw ? raw.coupon : undefined;
  let coupon = '';
  if (couponRaw && typeof couponRaw === 'object' && !Array.isArray(couponRaw)) {
    const codeRaw = 'code' in couponRaw ? couponRaw.code : undefined;
    const descriptionCouponRaw = 'description' in couponRaw ? couponRaw.description : undefined;
    const code = typeof codeRaw === 'string' ? codeRaw.trim() : '';
    const couponDescription = typeof descriptionCouponRaw === 'string' ? descriptionCouponRaw.trim() : '';
    if (code || couponDescription) coupon = [code ? `Cupom ${code}` : '', couponDescription].filter(Boolean).join(': ');
  }
  const rawTags = 'tags' in raw ? raw.tags : undefined;
  const tags = (Array.isArray(rawTags) ? rawTags : []).filter((t): t is string => typeof t === 'string').map(t => t.trim()).filter(t => t.length >= 2 && t.length <= 30).slice(0, 5)
    .map(name => ({ name, slug: slugify(name) })).filter(t => t.slug.length >= 2);
  const pageIssuesRaw = 'page_issues' in raw ? raw.page_issues : undefined;
  const descriptionRaw = 'description' in raw ? raw.description : undefined;
  const ratingRaw = 'rating' in raw ? raw.rating : undefined;
  const ratingCountRaw = 'rating_count' in raw ? raw.rating_count : undefined;
  return {
    isProductPage, pageIssues: typeof pageIssuesRaw === 'string' && pageIssuesRaw ? pageIssuesRaw : null,
    name: name.slice(0, 250), priceCurrent: price, priceOriginal: full && full > price ? full : price,
    rating: typeof ratingRaw === 'number' && Number.isFinite(ratingRaw) ? ratingRaw : 0,
    ratingCount: typeof ratingCountRaw === 'number' && Number.isFinite(ratingCountRaw) ? ratingCountRaw : 0,
    coupon, description: typeof descriptionRaw === 'string' ? descriptionRaw.slice(0, 2000) : '', tags,
  };
}

/** Manda o print (data URL) pro modelo de visão do OpenRouter e devolve o produto já interpretado. `declaredPrice`
 * é o preço do JSON-LD da página, usado pra corrigir (ou suprir) o preço lido no print — ver parseVisionProduct. */
// Recupera apenas propriedades completas de um objeto cortado; nunca completa valores ou strings parciais.
export function parsePartialVisionJson(content: string): unknown {
  const start = content.indexOf('{');
  if (start < 0) return null;
  let depth = 0, quoted = false, escaped = false;
  const boundaries: number[] = [];
  for (let i = start; i < content.length; i++) {
    const c = content[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') { if (--depth === 0) break; }
    else if (c === ',' && depth === 1) boundaries.push(i);
  }
  for (const end of boundaries.reverse()) {
    try {
      const candidate = JSON.parse(content.slice(start, end) + '}');
      if (candidate && candidate.is_product_page === true && typeof candidate.name === 'string' && typeof candidate.price_current === 'number') return candidate;
    } catch { /* tenta o último campo completo anterior */ }
  }
  return null;
}

export async function visionExtract(screenshotDataUrl: string, apiKey: string, model: string, declaredPrice: number | null = null): Promise<{ product: VisionProduct | null; error?: string }> {
  let formatError = 'O modelo de visão não retornou uma resposta.';
  let partial: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let result: any;
    try {
      const prompt = attempt === 0 ? VISION_PROMPT : VISION_PROMPT + '\nNa resposta anterior o JSON estava inválido. Devolva um único objeto JSON válido, com descrição breve e aspas escapadas corretamente.';
      result = await post('/api/v1/chat/completions', apiKey, {
        model, temperature: 0, max_tokens: attempt === 0 ? 2500 : 4000, response_format: { type: 'json_object' }, usage: { include: true },
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: screenshotDataUrl } }] }],
      }, 120_000);
    } catch (e) { return { product: null, error: e instanceof Error ? e.message : 'Falha ao chamar o modelo de visão.' }; }
    const choice = result?.choices?.[0], content = choice?.message?.content;
    if (typeof content === 'string') partial = parsePartialVisionJson(content) ?? partial;
    if (choice?.finish_reason === 'length') { formatError = 'Resposta do modelo foi interrompida por limite de tamanho.'; continue; }
    if (typeof content !== 'string' || !content.trim()) { formatError = 'O modelo de visão não retornou uma resposta.'; continue; }
    const start = content.indexOf('{'), end = content.lastIndexOf('}');
    if (start < 0 || end <= start) { formatError = 'Resposta do modelo sem objeto JSON.'; continue; }
    let data: unknown;
    const json = content.slice(start, end + 1);
    try { data = JSON.parse(json); }
    catch (e) {
      const match = e instanceof Error ? e.message.match(/position (\d+)/i) : null;
      const position = match ? Number(match[1]) : -1;
      // Só pontuação e classes de caracteres: nunca grava o texto da página ou do modelo.
      const context = position >= 0 ? json.slice(Math.max(0, position - 12), position + 12).replace(/[\p{L}\p{N}]/gu, 'x').replace(/\s/g, ' ') : '';
      formatError = `JSON inválido na resposta do modelo${position >= 0 ? ` (posição ${position}, contexto ${JSON.stringify(context)})` : ''}.`;
      continue;
    }
    const product = parseVisionProduct(data, declaredPrice);
    if (!product) { const issue = data && typeof data === 'object' && 'page_issues' in data ? data.page_issues : null; return { product: null, error: typeof issue === 'string' && issue ? issue : 'Sem nome ou preço reconhecíveis no print.' }; }
    return { product };
  }
  const recovered = parseVisionProduct(partial, declaredPrice);
  if (recovered) return { product: recovered };
  return { product: null, error: `${formatError} Foram feitas duas tentativas.` };
}

// ---- SEO título/descrição (Editor.kt::oneLine, prompts verbatim) --------------------------------------------------

const SEO_TITLE_PROMPT = `

Com base nas informações acima crie um título de meta SEO para uma página de produto em um site de descontos.
Mantenha-o conciso, com menos de 60 caracteres. Liste o máximo de características do produto que você conseguir.
O titulo deve chamar a atenção dos consumidores que estão na fase de pesquisa e ainda não estão decididos pela compra.
Não adicione informações que não existam nas informações do produto acima.
O output deve ser um objeto JSON com o campo "response" recebendo como valor o texto gerado. Exemplo:
{ "response": "titulo gerado" }
`;

const SEO_DESCRIPTION_PROMPT = `

Com base nas informações acima, sugira uma descrição curta e envolvente (com até 160 caracteres) para ser utilizada como Meta descrição uma página de desconto.
A descrição deve destacar a loja onde o produto está disponível, a avaliação dos consumidores e algum benefício importante do produto.
O objetivo é atrair cliques e otimizar para SEO.
Você pode usar alguns caracteres especiais com moderação, como por exemplo: ✓, » , « , ✅ e ➤
A descrição deve ser envolvente e clara, destacando o alto rating do produto e qualquer vantagem com base nas informações fornecidas.
Caso hajam avaliações, mencione o número de avaliações e a nota dos produtos, criando confiança no produto.
Não adicione informações que não existam nas informações do produto acima.
O output deve ser um objeto JSON com o campo "response" recebendo como valor o texto gerado. Exemplo:
{ "response": "descrição gerada" }
`;

async function oneLine(apiKey: string, model: string, prompt: string, max: number): Promise<string | null> {
  const call = (asJson: boolean, tokens: number) => post('/api/v1/chat/completions', apiKey, { model, temperature: 0.4, max_tokens: tokens, ...(asJson ? { response_format: { type: 'json_object' } } : {}), usage: { include: true }, messages: [{ role: 'user', content: prompt }] });
  let result: any; try { result = await call(true, 300); } catch { return null; }
  let text = result?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) { try { result = await call(false, 600); } catch { return null; } text = result?.choices?.[0]?.message?.content; }
  if (typeof text !== 'string') return null;
  const a = text.indexOf('{'), b = text.lastIndexOf('}'); if (a < 0 || b <= a) return null;
  let parsed: unknown; try { parsed = JSON.parse(text.slice(a, b + 1)); } catch { return null; }
  const value = parsed && typeof parsed === 'object' && 'response' in parsed ? parsed.response : undefined;
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
}

// ---- detalhes estruturados (Editor.kt::structured/parseStructured, mesmo filtro anti-alucinação) -------------------

export type TechnicalSpec = { label: string; value: string };
export type SellingPoint = { title: string; description: string };
export type UsageStep = { text: string; couponCode: string };
export type StructuredDetails = { technicalSpecs: TechnicalSpec[]; sellingPoints: SellingPoint[]; usageSteps: UsageStep[] };

const STRUCTURED_PROMPT = 'Extraia apenas fatos explícitos do título, descrição e condições da oferta. Na ficha técnica, use características objetivas e valores curtos: por exemplo, Chip | A18; Armazenamento | 128 GB; Tela | 6,1 polegadas. Não use o título como item, frases promocionais ou parágrafos. Limite cada valor a 100 caracteres. Nos destaques use títulos objetivos e descrições curtas, sem linguagem publicitária. Em instruções use somente condições explicitamente extraídas; não invente cupons, vantagens ou restrições.';
const STRUCTURED_SUFFIX = `
Use somente fatos explícitos nas fontes; não invente. Em technical_specs, value deve ser uma cópia literal curta do título ou descrição. Em usage_steps, text deve ser um trecho literal das condições extraídas e coupon_code opcional deve aparecer nelas. Responda somente JSON: {"response":{"technical_specs":[{"label":"...","value":"..."}],"selling_points":[{"title":"...","description":"..."}],"usage_steps":[{"text":"...","coupon_code":"..."}]}}.`;

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function stringField(item: unknown, key: string): string {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return '';
  const value = Object.entries(item).find(([k]) => k === key)?.[1];
  return typeof value === 'string' ? value.trim().slice(0, 1000) : '';
}

/** Mesmo filtro anti-alucinação de Editor.kt::parseStructured: só aceita valor/texto que apareça literalmente na fonte. */
export function parseStructuredDetails(raw: unknown, product: { name: string; description: string; coupon: string }): StructuredDetails | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const specsRaw = 'technical_specs' in raw ? raw.technical_specs : undefined;
  const pointsRaw = 'selling_points' in raw ? raw.selling_points : undefined;
  const stepsRaw = 'usage_steps' in raw ? raw.usage_steps : undefined;
  if (!Array.isArray(specsRaw) || !Array.isArray(pointsRaw) || !Array.isArray(stepsRaw)) return null;

  const source = normalize(product.name + ' ' + product.description);
  const conditions = normalize(product.coupon);

  const technicalSpecs = specsRaw.map((item): TechnicalSpec | null => {
    const label = stringField(item, 'label'), value = stringField(item, 'value');
    if (!label || !value || value.length > 100 || label.length > 80 || label.toLowerCase() === 'título' || !source.includes(normalize(value))) return null;
    return { label, value };
  }).filter((x): x is TechnicalSpec => x !== null).slice(0, 20);

  const sellingPoints = pointsRaw.map((item): SellingPoint | null => {
    const title = stringField(item, 'title'), description = stringField(item, 'description');
    return title && description ? { title, description } : null;
  }).filter((x): x is SellingPoint => x !== null).slice(0, 5);

  const usageSteps = stepsRaw.map((item): UsageStep | null => {
    const text = stringField(item, 'text'), code = stringField(item, 'coupon_code');
    if (!text || !conditions.includes(normalize(text))) return null;
    const validCode = !code || (/^[A-Za-z0-9_-]{1,64}$/.test(code) && new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(code)}(?![A-Za-z0-9_-])`, 'i').test(product.coupon));
    return validCode ? { text, couponCode: code } : null;
  }).filter((x): x is UsageStep => x !== null).slice(0, 10);

  return { technicalSpecs, sellingPoints, usageSteps };
}

/** Chama a IA (modelo do Editor) e devolve os detalhes já filtrados, ou null se a extração falhar (mantém sem detalhes).
 * Repete a tentativa inteira (chamada + parse do JSON + filtro), não só a falha de rede: um 403/5xx transitório do
 * OpenRouter já era coberto antes, mas uma resposta HTTP 200 com um texto que não é JSON válido passava direto sem
 * nova tentativa — visto na publicação 2000037399 (Netshoes): o mesmo produto, reprocessado manualmente logo depois
 * com o mesmo prompt e modelo, extraiu a ficha técnica normalmente, então não era um problema do prompt/produto, e
 * sim de uma resposta ruim pontual do modelo (igual o espírito do retry de mirrorImage/image mirror).
 * Além disso tolera o modelo escapar do wrapper "response" só pra alguns campos (visto ao vivo, publicação 2000037454,
 * Magalu/projetor: {"response":{"technical_specs":[...]},"selling_points":[...],"usage_steps":[...]} em vez de tudo
 * dentro de "response") — reproduz de forma consistente pra esse produto (descrição longa, muitos itens de ficha
 * técnica), não é sorte de retry: as duas tentativas erravam do mesmo jeito. Usa o que estiver dentro de "response"
 * pra cada campo, com a raiz do JSON como reserva pro que vazou, sem afrouxar o filtro anti-alucinação. */
export async function fetchStructuredDetails(apiKey: string, model: string, product: { name: string; description: string; coupon: string }, instructions: string): Promise<StructuredDetails | null> {
  const prompt = instructions + STRUCTURED_SUFFIX + `\nTítulo: ${product.name}\nDescrição: ${product.description}\nCondições extraídas: ${product.coupon}`;
  const attempt = async (): Promise<StructuredDetails | null> => {
    let result: any;
    try { result = await post('/api/v1/chat/completions', apiKey, { model, temperature: 0.4, max_tokens: 2500, response_format: { type: 'json_object' }, usage: { include: true }, messages: [{ role: 'user', content: prompt }] }); } catch { return null; }
    const text = result?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') return null;
    const a = text.indexOf('{'), b = text.lastIndexOf('}'); if (a < 0 || b <= a) return null;
    let parsed: unknown; try { parsed = JSON.parse(text.slice(a, b + 1)); } catch { return null; }
    const wrapped = deepProp(parsed, 'response');
    const merged = {
      technical_specs: propOf(wrapped, 'technical_specs') ?? propOf(parsed, 'technical_specs'),
      selling_points: propOf(wrapped, 'selling_points') ?? propOf(parsed, 'selling_points'),
      usage_steps: propOf(wrapped, 'usage_steps') ?? propOf(parsed, 'usage_steps'),
    };
    return parseStructuredDetails(merged, product);
  };
  return (await attempt()) ?? (await attempt());
}

// ---- descrição HTML: reaproveita DESCRIPTION_PROMPT de classify.ts, sanitiza com HTMLRewriter -----------------------

const ALLOWED_DESCRIPTION_TAGS: Record<string, true> = { h2: true, h3: true, h4: true, p: true, br: true, strong: true, b: true, i: true, em: true, u: true, ul: true, ol: true, li: true, dl: true, dt: true, dd: true, a: true };

/** Só os marcadores de texto do prompt (sem script/estilo/atributos soltos, só href em <a> http(s)); usa o parser HTML do Worker, não regex. */
export async function sanitizeDescriptionHtml(raw: string): Promise<string> {
  let text = raw.trim();
  const fence = /```(?:html)?\s*([\s\S]*?)```/.exec(text);
  if (fence) text = fence[1];
  const rewritten = new HTMLRewriter().on('*', {
    element(el) {
      if (el.tagName === 'script' || el.tagName === 'style') { el.remove(); return; }
      if (!ALLOWED_DESCRIPTION_TAGS[el.tagName]) { el.removeAndKeepContent(); return; }
      const href = el.tagName === 'a' ? el.getAttribute('href') : null;
      for (const [name] of [...el.attributes]) el.removeAttribute(name);
      if (href && /^https?:\/\//i.test(href)) el.setAttribute('href', href);
    },
  }).transform(new Response(`<!doctype html><body>${text}</body>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  const html = await rewritten.text();
  const body = /<body>([\s\S]*)<\/body>/.exec(html);
  return (body ? body[1] : html).trim();
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Igual a Publisher.kt::descriptionHtml: usa o texto do Editor de IA (já limpo) ou embrulha a descrição original em parágrafos; cupom em destaque no fim. */
export function fallbackDescriptionHtml(description: string, name: string, aiHtml: string, coupon: string): string {
  const couponHtml = coupon ? `<p><strong>${escapeHtml(coupon)}</strong></p>` : '';
  if (aiHtml.trim()) return aiHtml + couponHtml;
  const body = (description.trim() || name).split(/\n\s*\n/).map(p => p.trim()).filter(Boolean).map(p => `<p>${escapeHtml(p)}</p>`).join('');
  return body + couponHtml;
}

// ---- imagem: espelha a foto do OpenGraph no Firebase (mesmo arquivo nos dois slots; sem recorte/variantes) ----------

/** Algumas CDNs de imagem (ex.: Netshoes, Akamai) bloqueiam quem finge ser um navegador sem ser (sem User-Agent, ou
 * um User-Agent de navegador sem o fingerprint de TLS/HTTP2 que bate) — confirmado ao vivo (403 sem UA e com UA de
 * navegador, 200 com um User-Agent próprio e honesto). Não é o mesmo bloqueio da Magalu (Bot Manager com desafio de
 * JS de verdade): esse fetch de servidor continua bloqueado pra ela; quem resolve é a extensão, que busca a imagem
 * abrindo a URL numa aba de verdade do navegador do usuário antes de enviar (background.js::fetchProductImage),
 * chegando aqui já pronta como image_key — ver prioridade em uploadStoredImage logo abaixo. */
const IMAGE_FETCH_USER_AGENT = 'DescontoBomBot/1.0 (+https://descontobom.com)';

async function mirrorImageOnce(imageUrl: string, config: { account: string; bucket: string }): Promise<string | null> {
  let response: Response; try { response = await fetch(imageUrl, { headers: { 'User-Agent': IMAGE_FETCH_USER_AGENT } }); } catch { return null; }
  if (!response.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  const detected = detectImageType(bytes); if (!detected) return null;
  try { return await uploadBytesToFirebase(config, bytes, detected.type, detected.ext, 'extensao-chrome'); } catch { return null; }
}

/** Repete uma vez em caso de falha transitória (download da CDN da loja ou upload pro Firebase), mesmo espírito do
 * retry de fetchStructuredDetails: uma falha pontual nessa etapa publicava a oferta sem nenhuma imagem, em silêncio. */
export async function mirrorImage(imageUrl: string, config: { account: string; bucket: string }): Promise<string | null> {
  return (await mirrorImageOnce(imageUrl, config)) ?? (await mirrorImageOnce(imageUrl, config));
}

/** Imagem já buscada pela própria extensão (no navegador do usuário, que algumas CDNs com antibot aceitam mas um
 * fetch de servidor não — ver background.js::fetchProductImage); só sobe pro Firebase, sem tentar baixar de novo. */
async function uploadStoredImage(env: Env, key: string, config: { account: string; bucket: string }): Promise<string | null> {
  const obj = await env.DISCOUNT_UPLOADS?.get(key);
  if (!obj) return null;
  const bytes = new Uint8Array(await obj.arrayBuffer());
  const detected = detectImageType(bytes); if (!detected) return null;
  try { return await uploadBytesToFirebase(config, bytes, detected.type, detected.ext, 'extensao-chrome'); } catch { return null; }
}

// ---- imagem: Amazon não tem og:image no PDP; extrai a foto real do #landingImage do HTML capturado -----------------
// Mesma prioridade de atributos do AmazonPage.read() da Spider (ProductExtractor.kt): data-old-hires > primeira chave
// de data-a-dynamic-image > src. Usa HTMLRewriter (nativo do Worker); não testável no Node — ver sanitizeDescriptionHtml.

const AMAZON_IMAGE_IDS: Record<string, true> = { landingImage: true, imgBlkFront: true, 'main-image': true };

/** Só a parte pura (parse do JSON de data-a-dynamic-image), testável fora do HTMLRewriter. */
export function firstDynamicImageUrl(json: string): string | null {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const key = Object.keys(parsed)[0];
    return key && /^https?:\/\//i.test(key) ? key : null;
  } catch { return null; }
}

export async function extractAmazonImage(html: string): Promise<string | null> {
  let found: string | null = null;
  await new HTMLRewriter().on('img', {
    element(el) {
      if (found) return;
      const id = el.getAttribute('id');
      if (!id || !AMAZON_IMAGE_IDS[id]) return;
      const hires = el.getAttribute('data-old-hires');
      if (hires && /^https?:\/\//i.test(hires)) { found = hires; return; }
      const dynamic = el.getAttribute('data-a-dynamic-image');
      if (dynamic) { const key = firstDynamicImageUrl(dynamic); if (key) { found = key; return; } }
      const src = el.getAttribute('src');
      if (src && /^https?:\/\//i.test(src)) found = src;
    },
  }).transform(new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })).text();
  return found;
}

/** AliExpress não tem og:title/og:description e o og:image é um genérico fixo da marca pra todo produto (og:type vem
 * "activity", não "product" — o bloco de Open Graph parece pensado pra uma página de atividade/promo qualquer, não
 * pra PDP; confirmado direto num HTML capturado: publicação 2000037681, Smartwatch D20, veio com o logo vermelho da
 * AliExpress em vez da foto do produto). A foto real está no carrossel principal, <img class="aec-image …
 * mainImage--xxxxx">: o sufixo depois de "mainImage--" é um hash de build (CSS module) que muda a cada deploy do
 * front-end da AliExpress, então casa só pela presença das duas classes, não pelo nome completo. Pega a primeira
 * ocorrência (primeiro slide do carrossel = foto de capa do produto). */
export async function extractAliExpressImage(html: string): Promise<string | null> {
  let found: string | null = null;
  await new HTMLRewriter().on('img', {
    element(el) {
      if (found) return;
      const cls = el.getAttribute('class') || '';
      if (!cls.includes('aec-image') || !cls.includes('mainImage')) return;
      const src = el.getAttribute('src');
      if (src && /^https?:\/\//i.test(src)) found = src;
    },
  }).transform(new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })).text();
  return found;
}

/** Primeira URL http(s) de um valor de JSON-LD "image": pode vir como string única ou como array (schema.org aceita
 * os dois); usa o primeiro item válido do array. */
function jsonLdImageUrl(value: unknown): string | null {
  if (typeof value === 'string') return /^https?:\/\//i.test(value) ? value : null;
  if (Array.isArray(value)) { const url = value.find((v): v is string => typeof v === 'string' && /^https?:\/\//i.test(v)); return url ?? null; }
  return null;
}

/** Acha a imagem num nó de JSON-LD schema.org Product (@type pode ser a string sozinha ou um array de tipos), ou
 * desce por um "@graph" (vários sites, ex.: plugins de SEO no WordPress, agrupam todo o JSON-LD da página assim). */
export function jsonLdProductImage(node: unknown): string | null {
  const type = propOf(node, '@type');
  if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) {
    const found = jsonLdImageUrl(propOf(node, 'image'));
    if (found) return found;
  }
  const graph = propOf(node, '@graph');
  if (Array.isArray(graph)) for (const entry of graph) { const found = jsonLdProductImage(entry); if (found) return found; }
  return null;
}

/** Nós de JSON-LD da página, já interpretados (um script pode trazer um objeto ou um array deles). */
async function jsonLdNodes(html: string): Promise<unknown[]> {
  const scripts: string[] = [];
  await new HTMLRewriter().on('script[type="application/ld+json"]', {
    element() { scripts.push(''); },
    text(chunk) { scripts[scripts.length - 1] += chunk.text; },
  }).transform(new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })).text();
  const nodes: unknown[] = [];
  for (const raw of scripts) {
    let parsed: unknown; try { parsed = JSON.parse(raw); } catch { continue; }
    for (const node of Array.isArray(parsed) ? parsed : [parsed]) nodes.push(node);
  }
  return nodes;
}

/** Igual ProductExtractor.kt::picture (ld?.get("image")), verificado antes do og:image: várias lojas (ex.: Natura)
 * têm um og:image genérico de toda a marca (o logo, não o produto), mas o JSON-LD schema.org/Product da própria
 * página de produto (pensado pra rich snippets de busca) tem a foto certa. */
export async function extractJsonLdProductImage(html: string): Promise<string | null> {
  for (const node of await jsonLdNodes(html)) { const found = jsonLdProductImage(node); if (found) return found; }
  return null;
}

/** Preço de um nó JSON-LD schema.org/Product: offers.price (offers pode ser um objeto ou uma lista de ofertas),
 * descendo por "@graph" igual jsonLdProductImage. O schema.org aceita o preço como número ou como string. */
export function jsonLdProductPrice(node: unknown): number | null {
  const type = propOf(node, '@type');
  if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) {
    const offers = propOf(node, 'offers');
    for (const offer of Array.isArray(offers) ? offers : [offers]) {
      const raw = propOf(offer, 'price');
      const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(',', '.')) : NaN;
      if (Number.isFinite(value) && value > 0) return value;
    }
  }
  const graph = propOf(node, '@graph');
  if (Array.isArray(graph)) for (const entry of graph) { const found = jsonLdProductPrice(entry); if (found) return found; }
  return null;
}

/** Preço declarado pela própria loja no JSON-LD da página (o mesmo dado que ela manda pro Google Shopping). */
export async function extractJsonLdProductPrice(html: string): Promise<number | null> {
  for (const node of await jsonLdNodes(html)) { const found = jsonLdProductPrice(node); if (found) return found; }
  return null;
}

/** O print pode esconder o preço certo: o bloco de preço não entra na captura em algumas lojas (KaBuM, LG no
 * Firefox for Android), e aí o modelo de visão pega outro número da tela. Aconteceu duas vezes em produção: a fila
 * 70 publicou R$ 3.479,96 (o "Total" de um combo) no lugar de R$ 1.149,99, e a fila 88 publicou R$ 13.744,83 (o
 * total parcelado) no lugar dos R$ 11.577,89 que a LG declara. O preço do JSON-LD é a âncora: é o mesmo dado que a
 * loja manda pro Google Shopping.
 *
 * A faixa aceita é assimétrica de propósito. Pra baixo cabem até 30%, porque o preço em destaque na página é o à
 * vista/PIX e costuma ser menor que o declarado (LG: 10.999 à vista contra 11.577,89 declarado). Pra cima quase
 * não cabe nada: preço acima do declarado não é desconto, é outro número da tela (parcelamento, combo, frete). */
export function reconcilePrice(visionPrice: number, jsonLdPrice: number | null): number {
  if (jsonLdPrice == null) return visionPrice;
  const ratio = visionPrice / jsonLdPrice;
  return ratio >= 0.7 && ratio <= 1.02 ? visionPrice : jsonLdPrice;
}

// ---- link de afiliado Shopee (ShopeeApi.kt): a página não tem offerLink no HTML, só a API GraphQL de afiliados --------
// A Shopee exige que o link publicado seja o offerLink da nossa própria conta (Publisher.kt bloqueia a publicação sem
// ele, mesmo se o produto já tiver nome/preço/imagem extraídos por outra via); mantém o mesmo bloqueio aqui.

const SHOPEE_LONG_URL = /-i\.\d+\.(\d+)/;
const SHOPEE_SHORT_URL = /\/(?:product|opaanlp)\/\d+\/(\d+)/;

/** Mesmo par de regex de ShopeeApi.kt::itemId: link longo (…-i.<shopId>.<itemId>) ou o formato de link curto resolvido. */
export function shopeeItemId(url: string): string | null {
  return SHOPEE_LONG_URL.exec(url)?.[1] ?? SHOPEE_SHORT_URL.exec(url)?.[1] ?? null;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function propOf(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  return Object.entries(obj).find(([k]) => k === key)?.[1];
}
function deepProp(obj: unknown, ...keys: string[]): unknown {
  return keys.reduce<unknown>((cur, key) => propOf(cur, key), obj);
}
function stringProp(item: unknown, key: string): string {
  const value = propOf(item, key);
  return typeof value === 'string' ? value : '';
}

/**
 * Chama productOfferV2(itemId) na API de afiliados da Shopee (mesma assinatura SHA256 de ShopeeApi.kt::fetch) e
 * devolve só o offerLink; o resto do produto (nome/preço/imagem) já veio da visão computacional, diferente da Spider,
 * que usa a mesma chamada pra tudo porque a página da Shopee é um shell de JS sem nada no HTML.
 */
export async function shopeeAffiliateUrl(url: string, key: string, secret: string, endpoint = 'https://open-api.affiliate.shopee.com.br/graphql'): Promise<string | null> {
  let id = shopeeItemId(url);
  if (!id) {
    // link curto (s.shopee.com.br, shp.ee): resolve o primeiro salto; o navegador da extensão já costuma enviar a URL final,
    // então um único hop (sem a corrente de até 6 saltos de ShopeeApi.kt::resolveShort) cobre o caso defensivo.
    try {
      const redirectResponse = await fetch(url, { redirect: 'manual' });
      const location = redirectResponse.headers.get('location');
      if (location) id = shopeeItemId(location);
    } catch { /* segue sem id; falha abaixo */ }
  }
  if (!id) return null;

  const query = `{ productOfferV2(itemId:${id}){ nodes { offerLink } } }`;
  const payload = JSON.stringify({ query });
  const ts = Math.floor(Date.now() / 1000);
  const signature = await sha256Hex(`${key}${ts}${payload}${secret}`);

  let response: Response;
  try { response = await fetch(endpoint, { method: 'POST', headers: { Authorization: `SHA256 Credential=${key}, Signature=${signature}, Timestamp=${ts}`, 'Content-Type': 'application/json' }, body: payload }); }
  catch { return null; }
  if (!response.ok) return null;
  let body: unknown; try { body = await response.json(); } catch { return null; }
  const nodes = deepProp(body, 'data', 'productOfferV2', 'nodes');
  const offerLink = Array.isArray(nodes) ? stringProp(nodes[0], 'offerLink') : '';
  return offerLink || null;
}

// ---- link de afiliado AliExpress (AliExpressApi.kt + AliExpressRetry.kt) ----------------------------------------------
// Também sem dados úteis no HTML; usa a API REST de afiliados (aliexpress.affiliate.productdetail.get), assinada com
// HMAC-SHA256. Ao contrário da Shopee, a Publisher.kt NÃO bloqueia publicação sem promotion_link: cai de volta pra URL
// original (menos rígido — AliExpress não tem a mesma exigência contratual de link exclusivo da nossa conta).

const ALIEXPRESS_ID = /(\d{10,})\.html/;
const ALIEXPRESS_ENDPOINT = 'https://api-sg.aliexpress.com/sync';
const ALIEXPRESS_METHOD = 'aliexpress.affiliate.productdetail.get';

/** Mesmo regex de AliExpressApi.kt::productId: id numérico de 10+ dígitos antes de .html. */
export function aliexpressProductId(url: string): string | null {
  return ALIEXPRESS_ID.exec(url)?.[1] ?? null;
}

async function hmacSha256Hex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(signature)).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}

/** Mesmo critério de AliExpressRetry.kt::rateLimited: HTTP 429 ou corpo com error_response.code=ApiCallLimit (às vezes HTTP 200). */
function aliexpressRateLimited(status: number, body: string): boolean {
  if (status === 429) return true;
  try { return propOf(deepProp(JSON.parse(body), 'error_response'), 'code') === 'ApiCallLimit'; } catch { return false; }
}

/**
 * Chama aliexpress.affiliate.productdetail.get e devolve o promotion_link, com até duas tentativas em caso de limite
 * de chamadas transitório (mesmos atrasos de AliExpressRetry.kt: 2s, depois 4s). `wait` é injetável para teste.
 */
const defaultWait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

export async function aliexpressAffiliateUrl(url: string, key: string, secret: string, trackingId = 'descontobom', endpoint = ALIEXPRESS_ENDPOINT, wait: (ms: number) => Promise<void> = defaultWait): Promise<string | null> {
  const id = aliexpressProductId(url);
  if (!id) return null;

  const call = async (): Promise<{ status: number; body: string }> => {
    const params: Record<string, string> = {
      app_key: key, sign_method: 'sha256', timestamp: String(Date.now()),
      partner_id: 'iop-sdk-python-20220609', method: ALIEXPRESS_METHOD, simplify: 'false', format: 'json',
      fields: 'commission_rate,sale_price', product_ids: id, target_currency: 'BRL', target_language: 'PT',
      tracking_id: trackingId, country: 'BR',
    };
    const signed = Object.keys(params).sort().map(k => k + params[k]).join('');
    const form = new URLSearchParams(params);
    form.set('sign', await hmacSha256Hex(secret, signed));
    const response = await fetch(endpoint, { method: 'POST', body: form });
    return { status: response.status, body: await response.text() };
  };

  let result: { status: number; body: string };
  try { result = await call(); } catch { return null; }
  for (const waitMs of [2000, 4000]) {
    if (!aliexpressRateLimited(result.status, result.body)) break;
    await wait(waitMs);
    try { result = await call(); } catch { return null; }
  }
  if (result.status < 200 || result.status >= 300 || aliexpressRateLimited(result.status, result.body)) return null;

  let parsed: unknown; try { parsed = JSON.parse(result.body); } catch { return null; }
  const products = deepProp(parsed, 'aliexpress_affiliate_productdetail_get_response', 'resp_result', 'result', 'products', 'product');
  const node = Array.isArray(products) ? products[0] : undefined;
  const link = stringProp(node, 'promotion_link');
  return link || null;
}

// ---- links de afiliado sem API (Affiliate.apply() do ProductExtractor.kt): Amazon, Magalu e a rede Awin -------------
// Diferente de Shopee/AliExpress, é só transformação de texto (sem chamada de rede); roda pra qualquer loja que não
// seja um dos dois casos acima. Valores-padrão iguais a Defaults.kt (nunca configurados em app_settings hoje — a
// Spider também usa só os defaults locais, já que o Manager nunca sincronizou essas chaves pra ela).

const AWIN_MERCHANTS: Record<string, string> = { 'kabum.com.br': '17729', 'cea.com.br': '17648' };
const AMAZON_ASIN = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/;

/**
 * Link de afiliado da Amazon: extrai o ASIN e canoniza pra /dp/<asin> antes de acrescentar ?tag= (igual ao
 * UrlUtils.sanitize() + Affiliate.apply() do Android, que sempre recebem a URL já sem query string nessa altura).
 * Sem ASIN reconhecível, mantém a URL original e usa & em vez de ? se ela já tiver uma consulta, pra não gerar "??".
 */
export function amazonAffiliateUrl(url: string, tag: string): string {
  if (!tag) return url;
  const asin = AMAZON_ASIN.exec(url)?.[1];
  const canonical = asin ? `https://www.amazon.com.br/dp/${asin}` : url;
  return `${canonical}${canonical.includes('?') ? '&' : '?'}tag=${tag}`;
}

/** Link de afiliado via rede Awin (KaBuM, C&A): embrulha a URL original no redirecionador cread.php da Awin. */
export function awinAffiliateUrl(url: string, host: string, publisherId: string): string {
  const merchantId = Object.entries(AWIN_MERCHANTS).find(([domain]) => host.endsWith(domain))?.[1];
  if (!merchantId || !publisherId) return url;
  return `https://www.awin1.com/cread.php?awinmid=${merchantId}&awinaffid=${publisherId}&ued=${encodeURIComponent(url)}`;
}

/** Parâmetros que o gerador oficial da Magalu remove do link antes de aplicar o do parceiro (Affiliate.magaluStripped do Android). */
const MAGALU_STRIPPED: Record<string, true> = {
  partner_id: true, promoter_id: true, utm_source: true, utm_medium: true, utm_campaign: true, utm_content: true,
  utm_term: true, utm_id: true, utm_ad_id: true, utm_creative_id: true, gclid: true, fbclid: true, ads: true,
  patrocinado: true, force: true,
};

/**
 * Link de afiliado da Magalu, igual ao "web_affiliate_url" do gerador oficial (POST /api/v1/links/generate) e ao
 * Affiliate.magalu() do Android: endereço do produto sem rastreio + partner_id, promoter_id e utm_*. Se já tem o
 * nosso promoter_id, devolve como está; o de outro divulgador é trocado.
 */
export function magaluAffiliateUrl(url: string, settings: Map<string, string>): string {
  const partner = settings.get('magalu_partner_id') || '3440';
  const promoter = settings.get('magalu_promoter_id') || '5026011';
  if (!partner || !promoter) return url;
  const base = url.split('#')[0];
  if (new RegExp(`[?&]promoter_id=${escapeRegExp(promoter)}(&|$)`).test(base)) return url;
  const queryIndex = base.indexOf('?');
  const path = queryIndex === -1 ? base : base.slice(0, queryIndex);
  const queryString = queryIndex === -1 ? '' : base.slice(queryIndex + 1);
  const kept = queryString ? queryString.split('&').filter((p) => p && !MAGALU_STRIPPED[p.split('=')[0].toLowerCase()]) : [];
  const added = [
    `partner_id=${encodeURIComponent(partner)}`,
    `promoter_id=${encodeURIComponent(promoter)}`,
    `utm_campaign=${encodeURIComponent(settings.get('magalu_utm_campaign') || 'ofertas')}`,
    `utm_source=${encodeURIComponent(settings.get('magalu_utm_source') || 'descontobom')}`,
    `utm_medium=${encodeURIComponent(settings.get('magalu_utm_medium') || 'site')}`,
  ];
  return `${path}?${[...kept, ...added].join('&')}`;
}

/** Mesma ordem de ProductExtractor.kt::Affiliate.apply. */
export function applyStaticAffiliate(url: string, host: string, settings: Map<string, string>): string {
  if (host.endsWith('magazineluiza.com.br') || host.endsWith('magalu.com')) return magaluAffiliateUrl(url, settings);
  if (host.endsWith('amazon.com.br')) return amazonAffiliateUrl(url, settings.get('amazon_tag') || 'descontobom06-20');
  return awinAffiliateUrl(url, host, settings.get('awin_publisher_id') || '1705131');
}

// ---- orquestração ---------------------------------------------------------------------------------------------------

type QueueItem = { id: number; url: string; opengraph: string; html_key: string | null; screenshot_key: string | null; image_key: string | null; page_title: string | null; affiliate_url: string | null };

async function settingsMap(env: Env): Promise<Map<string, string>> {
  const rows = await env.DB.prepare('SELECT key,value FROM app_settings').all<{ key: string; value: string }>();
  return new Map(rows.results.map(r => [r.key, r.value]));
}

function bufferToBase64(bytes: Uint8Array): string {
  let binary = ''; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}

/** Reserva até BATCH_PER_TICK itens pendentes de extensões ativas (ou com a reserva anterior expirada) e processa um a um. */
export async function prepareExtensionOffers(env: Env): Promise<void> {
  for (let i = 0; i < BATCH_PER_TICK; i++) {
    const claimed = await claimNext(env);
    if (!claimed) return;
    try { await processOne(env, claimed); }
    catch (e) { await finish(env, claimed.id, 'failed', e instanceof Error ? e.message.slice(0, 500) : 'Falha inesperada ao preparar a oferta.'); }
  }
}

async function claimNext(env: Env): Promise<QueueItem | null> {
  const now = new Date().toISOString(), until = new Date(Date.now() + LEASE_MS).toISOString(), token = crypto.randomUUID();
  return await env.DB.prepare(`UPDATE discount_queue SET status='leased',lease_token=?,lease_until=?,attempts=attempts+1 WHERE id=(SELECT q.id FROM discount_queue q JOIN extensions e ON e.id=q.extension_id WHERE (q.status='pending' OR (q.status='leased' AND q.lease_until<?)) AND e.enabled=1 ORDER BY q.id ASC LIMIT 1) RETURNING id,url,opengraph,html_key,screenshot_key,image_key,page_title,affiliate_url`)
    .bind(token, until, now).first<QueueItem>();
}

async function finish(env: Env, id: number, status: 'done' | 'failed', error: string | null, siteUrl: string | null = null): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE discount_queue SET status=?,error=?,completed_at=?,site_url=?,lease_token=NULL,lease_until=NULL WHERE id=?').bind(status, error, now, siteUrl || '', id).run();
}

async function processOne(env: Env, item: QueueItem): Promise<void> {
  if (!item.screenshot_key || !env.DISCOUNT_UPLOADS) { await finish(env, item.id, 'failed', 'Sem print capturado; não é possível ler o produto.'); return; }
  const settings = await settingsMap(env);
  if (!env.SETTINGS_ENCRYPTION_KEY) { await finish(env, item.id, 'failed', 'Criptografia das configurações indisponível.'); return; }
  const visionKeyEnc = settings.get('visionApiKey'), siteUrl = (settings.get('siteUrl') || '').replace(/\/+$/, ''), siteKeyEnc = settings.get('siteApiKey');
  if (!visionKeyEnc) { await finish(env, item.id, 'failed', 'Configure a chave do OpenRouter (Vision Crawler Settings).'); return; }
  if (!siteUrl || !siteKeyEnc) { await finish(env, item.id, 'failed', 'Configure o site e a chave da API do site (Conexões).'); return; }
  const visionKey = await decrypt(visionKeyEnc, env.SETTINGS_ENCRYPTION_KEY);
  const siteKey = await decrypt(siteKeyEnc, env.SETTINGS_ENCRYPTION_KEY);
  const visionModel = settings.get('visionModel') || 'google/gemini-2.5-flash-lite';
  const editorModel = settings.get('editorModel') || 'google/gemini-2.5-flash-lite';

  const screenshotObj = await env.DISCOUNT_UPLOADS.get(item.screenshot_key);
  if (!screenshotObj) { await finish(env, item.id, 'failed', 'Print da captura não encontrado.'); return; }
  const screenshotBytes = new Uint8Array(await screenshotObj.arrayBuffer());
  const screenshotDataUrl = 'data:image/png;base64,' + bufferToBase64(screenshotBytes);

  // HTML da página, carregado só se alguém precisar (conferência do preço e, mais abaixo, busca da imagem).
  let htmlText: string | null = null;
  const html = async () => {
    if (htmlText !== null) return htmlText || null;
    const htmlObj = item.html_key ? await env.DISCOUNT_UPLOADS?.get(item.html_key) : null;
    htmlText = htmlObj ? await htmlObj.text() : '';
    return htmlText || null;
  };

  // Preço que a própria loja declara no JSON-LD da página: corrige leitura errada do print e supre a leitura
  // quando o bloco de preço simplesmente não entra na captura (ver parseVisionProduct).
  const pageHtml = await html();
  const declaredPrice = pageHtml ? await extractJsonLdProductPrice(pageHtml) : null;
  const { product, error } = await visionExtract(screenshotDataUrl, visionKey, visionModel, declaredPrice);
  if (!product) { await finish(env, item.id, 'failed', `Não foi possível ler o produto no print: ${error || 'formato inesperado'}`); return; }
  if (!priceLooksValid(product.priceOriginal ?? product.priceCurrent, product.priceCurrent)) { await finish(env, item.id, 'failed', `Preço suspeito (R$ ${product.priceCurrent} de R$ ${product.priceOriginal ?? product.priceCurrent}).`); return; }

  let host = ''; try { host = new URL(item.url).hostname; } catch { /* mantém vazio: falha a seguir */ }
  const stores = await env.CATALOG_DB.prepare('SELECT id,name,domain FROM stores WHERE deleted_at IS NULL').all<CatalogStore>();
  const store = matchStore(stores.results, host);
  if (!store) { await finish(env, item.id, 'failed', `Loja ${host} não cadastrada no site.`); return; }

  // Shopee: a Publisher.kt da Spider recusa publicar sem o offerLink da nossa própria conta (link de outro afiliado
  // não é aceito); o Worker segue a mesma regra, bloqueando o item em vez de publicar com a URL crua da página.
  let affiliateUrl = item.url;
  if (item.affiliate_url) {
    // Mercado Livre: diferente de toda outra loja, o link de afiliado não dá pra montar por código/API — só gerando
    // pelo componente "Compartilhar" da barra de afiliados, no navegador de verdade do usuário. A extensão já clica,
    // lê o campo e manda pronto (extension-source.ts valida que só vem daí); usa direto, sem rodar nenhuma lógica
    // de afiliado abaixo (nem Shopee/AliExpress, nem a transformação estática da Amazon/Magalu/Awin).
    affiliateUrl = item.affiliate_url;
  } else if (store.domain === 'shopee.com.br') {
    const shopeeKeyEnc = settings.get(credentialKey('shopee.com.br', 'app_key')), shopeeSecretEnc = settings.get(credentialKey('shopee.com.br', 'app_secret'));
    if (!shopeeKeyEnc || !shopeeSecretEnc) { await finish(env, item.id, 'failed', 'Configure as credenciais de afiliado da Shopee (Loja → Credenciais) para publicar itens dessa loja.'); return; }
    const shopeeKey = await decrypt(shopeeKeyEnc, env.SETTINGS_ENCRYPTION_KEY), shopeeSecret = await decrypt(shopeeSecretEnc, env.SETTINGS_ENCRYPTION_KEY);
    const offerLink = await shopeeAffiliateUrl(item.url, shopeeKey, shopeeSecret);
    if (!offerLink) { await finish(env, item.id, 'failed', 'A Shopee não devolveu o link de afiliado da nossa conta para esse item; oferta não publicada (link de outro afiliado não é aceito).'); return; }
    affiliateUrl = offerLink;
  } else if (store.domain === 'aliexpress.com') {
    // Sem bloqueio: Publisher.kt não exige promotion_link pra AliExpress (diferente da Shopee); sem credencial ou
    // sem a API devolver o link, mantém affiliateUrl = item.url (a própria URL submetida, como já era antes).
    const aliKeyEnc = settings.get(credentialKey('aliexpress.com', 'app_key')), aliSecretEnc = settings.get(credentialKey('aliexpress.com', 'app_secret'));
    if (aliKeyEnc && aliSecretEnc) {
      const aliKey = await decrypt(aliKeyEnc, env.SETTINGS_ENCRYPTION_KEY), aliSecret = await decrypt(aliSecretEnc, env.SETTINGS_ENCRYPTION_KEY);
      const aliTrackingEnc = settings.get(credentialKey('aliexpress.com', 'tracking_id'));
      const aliTracking = (aliTrackingEnc ? await decrypt(aliTrackingEnc, env.SETTINGS_ENCRYPTION_KEY) : '') || 'descontobom';
      const promotionLink = await aliexpressAffiliateUrl(item.url, aliKey, aliSecret, aliTracking);
      if (promotionLink) affiliateUrl = promotionLink;
    }
  } else {
    // Amazon (tag de afiliado), Magalu (gerador oficial de link) e a rede Awin (KaBuM, C&A): sem API, só transformação
    // de texto (Affiliate.apply() do Android) — roda pro host real da página, não pelo domínio cadastrado da loja.
    affiliateUrl = applyStaticAffiliate(item.url, host, settings);
  }

  let opengraph: Record<string, string> = {}; try { opengraph = JSON.parse(item.opengraph || '{}'); } catch { /* segue sem OpenGraph */ }
  const categoryEnabled = settings.get('categoryEnabled') !== '0', editorTags = settings.get('editorTags') === '1', editorDescription = settings.get('editorDescription') !== '0', editorSeoTitle = settings.get('editorSeoTitle') === '1', editorSeoDescription = settings.get('editorSeoDescription') === '1';
  const categories = categoryEnabled ? (await env.CATALOG_DB.prepare("SELECT id,name,description FROM categories WHERE deleted_at IS NULL ORDER BY name").all<Category>()).results : [];
  const base = buildBase({ name: product.name, description: product.description, store_name: store.name, full_price: product.priceOriginal ?? product.priceCurrent, discounted_price: product.priceCurrent, rating: product.rating, rating_count: product.ratingCount }, product.tags);

  let categoryIds: number[] = [], aiTags: Tag[] = [];
  if (categoryEnabled || editorTags) {
    // Mesma lógica de classify.ts::reclassify: um modelo Jev (typesafe/jev-...) não entende o prompt de chat normal,
    // precisa do endpoint de decisões (decisions()); e quando categoryModel difere de editorModel, tags e categorias
    // são pedidas em chamadas separadas (cada uma com seu próprio modelo) em vez de uma única chamada combinada.
    const categoryModel = settings.get('categoryModel')?.trim() || editorModel;
    const isDecisionModel = categoryModel.replace(/^~/, '').toLowerCase().startsWith('typesafe/jev');
    try {
      if (categoryEnabled && !isDecisionModel && categoryModel === editorModel) {
        const classified = await chat(visionKey, categoryModel, base, categories, editorTags, settings);
        categoryIds = classified.categories || [];
        aiTags = (classified.tags || []).map(name => ({ name, slug: slugify(name) })).filter(t => t.slug.length >= 2);
      } else {
        const [ids, tagNames] = await Promise.all([
          categoryEnabled ? (isDecisionModel ? decisions(visionKey, categoryModel, base, categories, settings) : chat(visionKey, categoryModel, base, categories, false, settings).then(r => r.categories || [])) : Promise.resolve([]),
          editorTags ? chat(visionKey, editorModel, base, [], true, settings).then(r => r.tags || []) : Promise.resolve([]),
        ]);
        categoryIds = ids;
        aiTags = tagNames.map(name => ({ name, slug: slugify(name) })).filter(t => t.slug.length >= 2);
      }
    } catch (e) { console.error('Classificação falhou para', item.id, e); }
  }

  let descriptionHtml = '';
  if (editorDescription && product.description.trim().length >= 300) {
    try {
      const result = await post('/api/v1/chat/completions', visionKey, { model: editorModel, temperature: 0.4, max_tokens: 6000, usage: { include: true }, messages: [{ role: 'user', content: base + (settings.get('promptDescription') || DESCRIPTION_PROMPT) }] }, 150_000);
      const text = result?.choices?.[0]?.message?.content;
      if (typeof text === 'string' && text.trim()) { const clean = await sanitizeDescriptionHtml(text); if (clean.length >= 200) descriptionHtml = clean; }
    } catch (e) { console.error('Descrição IA falhou para', item.id, e); }
  }
  const seoTitle = editorSeoTitle ? await oneLine(visionKey, editorModel, base + (settings.get('promptSeoTitle') || SEO_TITLE_PROMPT), 70).catch(() => null) : null;
  const seoDescription = editorSeoDescription ? await oneLine(visionKey, editorModel, base + (settings.get('promptSeoDescription') || SEO_DESCRIPTION_PROMPT), 160).catch(() => null) : null;
  const editorStructured = settings.get('editorStructured') !== '0';
  const structuredDetails = editorStructured
    ? await fetchStructuredDetails(visionKey, editorModel, { name: product.name, description: product.description, coupon: product.coupon }, settings.get('promptStructured') || STRUCTURED_PROMPT).catch(() => null)
    : null;

  let pictureUrl: string | null = null;
  // Algumas lojas (ex.: Lojas Renner) escrevem a imagem como URL relativa ao protocolo ("//cdn.../foto.jpg"); a
  // extensão já normaliza isso na captura (ver captureFn em popup.js), mas instalações antigas ainda podem mandar
  // assim — sem isso a oferta publicava sem foto, mesmo com og:image presente.
  const ogImageRaw = opengraph['og:image'];
  const ogImage = ogImageRaw && ogImageRaw.startsWith('//') ? 'https:' + ogImageRaw : ogImageRaw;
  const needsImage = item.image_key || (ogImage && /^https?:\/\//i.test(ogImage)) || item.html_key;
  if (needsImage) {
    const firebase = await firebaseConfig(env);
    if (firebase) {
      // Prioridade, igual ProductExtractor.kt::picture, com uma exceção: AliExpress (og:type "activity", og:image
      // genérico da marca pra todo produto, sem JSON-LD — publicação 2000037681 publicou com o logo da AliExpress
      // em vez da foto por causa disso) tem prioridade própria, antes até de confiar na imagem que a extensão já
      // buscou: o CDN de imagem da AliExpress não bloqueia fetch de servidor (diferente da Magalu/Akamai, onde o
      // byte já buscado pela extensão é a única saída), então vale mais extrair a foto certa do HTML do que confiar
      // num image_key que pode ter vindo do mesmo og:image genérico (extensões antigas, antes desse fix). Pro resto:
      // imagem já buscada pela própria extensão no navegador do usuário (funciona mesmo em CDNs com antibot, ex.:
      // Magalu) > extração específica da Amazon (que não tem og:image nem JSON-LD confiável) > JSON-LD
      // schema.org/Product do HTML (várias lojas, ex.: Natura, têm um og:image genérico da marca — o logo, não o
      // produto — mas o JSON-LD da própria página tem a foto certa) > URL do og:image (último recurso).
      if (store.domain === 'aliexpress.com') {
        const text = await html();
        if (text) { const aliImage = await extractAliExpressImage(text); if (aliImage) pictureUrl = await mirrorImage(aliImage, firebase); }
      }
      if (!pictureUrl && item.image_key) pictureUrl = await uploadStoredImage(env, item.image_key, firebase);
      if (!pictureUrl && host.endsWith('amazon.com.br')) {
        const text = await html();
        if (text) { const amazonImage = await extractAmazonImage(text); if (amazonImage) pictureUrl = await mirrorImage(amazonImage, firebase); }
      }
      if (!pictureUrl) {
        const text = await html();
        if (text) { const ldImage = await extractJsonLdProductImage(text); if (ldImage) pictureUrl = await mirrorImage(ldImage, firebase); }
      }
      if (!pictureUrl && ogImage && /^https?:\/\//i.test(ogImage)) pictureUrl = await mirrorImage(ogImage, firebase);
    }
  }

  const tags = mergeTags(staticTags(product.priceOriginal ?? product.priceCurrent, product.priceCurrent), product.tags, aiTags);
  const { id: promotionId, slug } = offerSlug(product.name, store.name);
  const now = new Date().toISOString();
  const payload = {
    publishing_id: Math.floor(Date.now() / 1000), promotion_id: promotionId, name: product.name,
    description: fallbackDescriptionHtml(product.description, product.name, descriptionHtml, product.coupon),
    discount_info: product.coupon,
    full_price: product.priceOriginal ?? product.priceCurrent, discounted_price: product.priceCurrent,
    discount_percentage: (product.priceOriginal && product.priceOriginal > product.priceCurrent) ? (product.priceOriginal - product.priceCurrent) / product.priceOriginal : 0,
    slug, store_url: affiliateUrl, store_affiliate_url: affiliateUrl, source_url: item.url, created_at: now, updated_at: now,
    store: { id: store.id, name: store.name, domain: store.domain },
    images: pictureUrl ? [{ name: 'thumb', url: pictureUrl }, { name: 'cover', url: pictureUrl }] : [],
    video: '', tags: tags.map(t => t.slug), tags_detail: tags.map(t => ({ name: t.name, slug: t.slug })),
    categories: categoryIds.map(id => ({ id })),
    ...(structuredDetails ? { technical_specs: structuredDetails.technicalSpecs, selling_points: structuredDetails.sellingPoints, usage_steps: structuredDetails.usageSteps.map(s => s.couponCode ? { text: s.text, coupon_code: s.couponCode } : { text: s.text }) } : {}),
    seo: { title: seoTitle || truncate(product.name, 50), description: seoDescription || truncate(product.description || product.name, 155), picture: pictureUrl || '', rating: product.rating, rating_count: product.ratingCount },
  };

  let lastError = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    let response: Response; try { response = await fetch(`${siteUrl}/api/promotions`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': siteKey }, body: JSON.stringify(payload) }); }
    catch (e) { lastError = e instanceof Error ? e.message : 'Falha de rede ao publicar.'; break; }
    if (response.status === 200 || response.status === 201) {
      const data = await response.json().catch(() => null) as {slug?:unknown} | null;
      const actualSlug = typeof data?.slug === 'string' && /^[a-z0-9-]{1,240}$/.test(data.slug) ? data.slug : slug;
      await finish(env, item.id, 'done', null, `${siteUrl}/promocao/${actualSlug}`); return;
    }
    lastError = `HTTP ${response.status}: ${(await response.text().catch(() => '')).slice(0, 160)}`;
    if (response.status !== 500) break; // só repete erro de servidor, como o Publisher da Spider
  }
  await finish(env, item.id, 'failed', lastError || 'Falha ao publicar no site.');
}
