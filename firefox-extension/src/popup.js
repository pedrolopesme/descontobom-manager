import { getConfig } from './shared.js';

const AFFILIATE_TIMEOUT_MS = 8000; // teto da espera pelo link de afiliado do Mercado Livre; passou disso, envia sem ele

const statusEl = document.getElementById('status');
const sendButton = document.getElementById('send');
const titleEl = document.getElementById('page-title');
const urlEl = document.getElementById('page-url');
const versionEl = document.getElementById('version');
const historySection = document.getElementById('history');
const historyList = document.getElementById('history-list');
const previewSection = document.getElementById('preview');
const previewImage = document.getElementById('preview-image');
const previewImageEmpty = document.getElementById('preview-image-empty');
const previewTitle = document.getElementById('preview-title');
const previewAffiliate = document.getElementById('preview-affiliate');

const STATUS_LABELS = { pending: 'Aguardando', leased: 'Processando', done: 'Publicado', failed: 'Falhou' };

versionEl.textContent = 'v' + (chrome.runtime.getManifest().version || '');

/** Roda na página (mundo isolado): HTML visível, título e os itens de OpenGraph/Twitter Card relevantes. */
function captureFn() {
  const MAX_HTML = 2_000_000;
  let html = document.documentElement ? document.documentElement.outerHTML : '';
  if (html.length > MAX_HTML) html = html.slice(0, MAX_HTML);
  const opengraph = {};
  const metas = document.querySelectorAll('meta[property^="og:"], meta[property^="product:"], meta[name^="twitter:"]');
  for (const meta of metas) {
    if (Object.keys(opengraph).length >= 20) break;
    const key = meta.getAttribute('property') || meta.getAttribute('name');
    let value = meta.getAttribute('content');
    // Algumas lojas (ex.: Lojas Renner) escrevem a imagem como URL relativa ao protocolo ("//cdn.../foto.jpg", sem
    // "https:"); o atributo content não resolve isso sozinho (diferente de <img src>/<a href>), então sem isso a
    // oferta ficava sem foto (nem a prévia nem o Manager reconhecem como URL http(s) válida).
    if (value && value.startsWith('//')) value = location.protocol + value;
    if (key && value && !(key in opengraph)) opengraph[key] = value.slice(0, 2000);
  }
  // Algumas lojas (ex.: Natura) têm um og:image genérico de toda a marca (o logo, não o produto), mas o JSON-LD
  // schema.org/Product da própria página (pensado pra rich snippets de busca) costuma ter a foto certa — mesma
  // prioridade do Worker (offer-pipeline.ts::extractJsonLdProductImage, igual ProductExtractor.kt::picture).
  let jsonLdImage = '';
  const productImageOf = (node) => {
    if (!node || typeof node !== 'object') return '';
    const type = node['@type'];
    if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) {
      const image = node.image;
      const url = typeof image === 'string' ? image : Array.isArray(image) ? image.find((v) => typeof v === 'string') : '';
      if (url && /^https?:\/\//i.test(url)) return url;
    }
    if (Array.isArray(node['@graph'])) for (const entry of node['@graph']) { const found = productImageOf(entry); if (found) return found; }
    return '';
  };
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    if (jsonLdImage) break;
    try {
      const parsed = JSON.parse(script.textContent || '');
      for (const node of Array.isArray(parsed) ? parsed : [parsed]) { const found = productImageOf(node); if (found) { jsonLdImage = found; break; } }
    } catch { /* JSON-LD inválido; ignora e segue pro og:image */ }
  }
  // Amazon não tem og:image nem JSON-LD de imagem confiável no PDP; a foto real fica no <img id="landingImage">
  // (ou imgBlkFront/main-image, variações mais antigas do layout) — mesma prioridade de atributos do
  // AmazonPage.read() da Spider (ProductExtractor.kt) e do Worker (offer-pipeline.ts::extractAmazonImage):
  // data-old-hires > primeira chave de data-a-dynamic-image > src.
  let amazonImage = '';
  for (const id of ['landingImage', 'imgBlkFront', 'main-image']) {
    const el = document.getElementById(id);
    if (!el) continue;
    const hires = el.getAttribute('data-old-hires');
    if (hires && /^https?:\/\//i.test(hires)) { amazonImage = hires; break; }
    const dynamic = el.getAttribute('data-a-dynamic-image');
    if (dynamic) {
      try {
        const parsed = JSON.parse(dynamic);
        const key = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.keys(parsed)[0] : '';
        if (key && /^https?:\/\//i.test(key)) { amazonImage = key; break; }
      } catch { /* JSON inválido; ignora e segue pro src */ }
    }
    const src = el.getAttribute('src');
    if (src && /^https?:\/\//i.test(src)) { amazonImage = src; break; }
  }
  // AliExpress não tem og:title/og:description e o og:image é um genérico fixo da marca (logo vermelho) pra todo
  // produto (og:type vem "activity", não "product"), sem JSON-LD — mesma situação de offer-pipeline.ts::
  // extractAliExpressImage; a foto real está no carrossel principal, <img class="aec-image mainImage--xxxxx">
  // (o sufixo é um hash de build que muda a cada deploy do front-end, então casa só pela presença das duas
  // classes), pega o primeiro (capa do produto).
  const aliImg = document.querySelector('img.aec-image[class*="mainImage"]');
  const aliSrc = aliImg ? aliImg.getAttribute('src') : '';
  const aliexpressImage = aliSrc && /^https?:\/\//i.test(aliSrc) ? aliSrc : '';
  return { html, opengraph, jsonLdImage, amazonImage, aliexpressImage, title: document.title || '' };
}

/** Mesma checagem de domínio/apelidos do Mercado Livre em store-settings.ts/extension-source.ts (backend). */
function isMercadoLivreHost(hostname) {
  const h = hostname.toLowerCase().replace(/^www\./, '');
  return h === 'mercadolivre.com.br' || h.endsWith('.mercadolivre.com.br') || h === 'mercadolivre.com' || h.endsWith('.mercadolivre.com') || h === 'mercadolibre.com' || h.endsWith('.mercadolibre.com') || h === 'meli.la' || h.endsWith('.meli.la');
}

/** O Mercado Livre não deixa montar o link de afiliado por conta própria, mas a barra de afiliados monta: o botão
 * "Compartilhar" chama a API dela, `POST /affiliate-program/api/v2/stripe/user/links` com {url, tag}, e recebe de
 * volta o `short_url` (o meli.la). É essa chamada que é feita aqui.
 *
 * Por que não clicar no botão, como antes: com o popup da extensão em primeiro plano no Firefox for Android a aba
 * fica oculta, o requestAnimationFrame é pausado e o popover nunca chega a ser montado — o diagnóstico voltava
 * aria-expanded=false mesmo depois de 8s, e o popover só aparecia quando se voltava pra página. Nenhuma espera
 * resolvia. A API não depende de renderização, então funciona com a aba em segundo plano.
 *
 * Roda no mundo da página (world: 'MAIN'), não no mundo isolado do content script: no isolado o fetch cruza a
 * fronteira de compartimentos do Firefox e a rejeição volta como "non-unwrappable cross-compartment wrapper".
 * No mundo da página o fetch é o mesmo que o site usa, com os cookies e o CSRF da sessão.
 *
 * O resultado sai por um atributo do <html>, não por Promise: função injetada que devolve Promise deixa o
 * executeScript preso se o contexto da página morrer no meio (foi o travamento original), e o atributo é lido dos
 * dois mundos. Nada aqui devolve objeto de erro — só string montada com String(), que atravessa qualquer
 * fronteira. */
function startMercadoLivreApiLink() {
  const raiz = document.documentElement;
  const anotar = (texto) => { try { raiz.setAttribute('data-descontobom-ml', texto); } catch (e) { /* nada a fazer */ } };
  anotar('buscando');
  try {
    const meta = document.querySelector('meta[name="csrf-token"]');
    const headers = { 'Content-Type': 'application/json' };
    const token = meta && meta.getAttribute('content');
    if (token) headers['X-CSRF-TOKEN'] = String(token).trim();
    // A API só responde em www. Não serve usar location.origin: a página de produto costuma vir de um subdomínio
    // (produto.mercadolivre.com.br), que não serve essa rota e devolvia 404 em /v2/stripe/user/tags. O widget
    // monta "https://www" + sufixo do domínio, o que quebra quando não há subdomínio nenhum (viraria www.com.br);
    // aqui o domínio é reconhecido pelo nome, então os dois casos funcionam.
    const dominio = (location.host.match(/mercadoli(?:vre|bre)\.com(?:\.[a-z]{2})?$/i) || [location.host])[0];
    const base = 'https://www.' + dominio + '/affiliate-program/api';
    const pedir = (caminho, metodo, corpo) => fetch(base + caminho, {
      method: metodo || 'GET', credentials: 'include', headers, body: corpo ? JSON.stringify(corpo) : undefined,
    }).then((r) => {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' em ' + caminho);
      return r.json();
    });

    pedir('/v2/stripe/user/tags')
      .then((dados) => {
        // A tag identifica a campanha do afiliado; o widget usa a primeira quando o usuário não escolheu nenhuma.
        const tags = (dados && dados.tags) || [];
        const primeira = tags.length ? tags[0] : null;
        const tag = typeof primeira === 'string' ? primeira : (primeira && (primeira.tag || primeira.name)) || null;
        const corpo = { url: location.href };
        if (tag) corpo.tag = String(tag);
        return pedir('/v2/stripe/user/links', 'POST', corpo);
      })
      .then((dados) => {
        const link = dados && (dados.short_url || dados.list_url);
        anotar(link ? 'ok:' + String(link) : 'erro:resposta sem short_url');
      })
      .catch((e) => anotar('erro:' + String((e && e.message) || e || 'falha na API')));
  } catch (e) {
    anotar('erro:' + String((e && e.message) || e || 'falha ao iniciar'));
  }
  return 'iniciado';
}

function readMercadoLivreApiLink() {
  return document.documentElement.getAttribute('data-descontobom-ml') || '';
}

function clearMercadoLivreApiLink() {
  document.documentElement.removeAttribute('data-descontobom-ml');
}

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = kind || '';
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

/** Monta cada linha do histórico via DOM (não innerHTML): título/url vêm do que o usuário navegou, sem confiar neles como HTML. */
function renderHistory(items) {
  historyList.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = 'Nenhum envio ainda.';
    historyList.append(empty);
    return;
  }
  for (const item of items.slice(0, 6)) {
    const row = document.createElement('div');
    row.className = 'history-item';

    const status = document.createElement('span');
    status.className = 'history-status ' + item.status;
    status.textContent = STATUS_LABELS[item.status] || item.status;

    const info = document.createElement('div');
    info.className = 'history-info';
    const title = document.createElement('strong');
    title.textContent = item.title || hostOf(item.url);
    title.title = item.title || item.url;
    info.append(title);
    if (item.status === 'done' && item.site_url) {
      const link = document.createElement('a');
      link.href = item.site_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Ver oferta publicada →';
      info.append(link);
    } else {
      const sub = document.createElement('span');
      sub.textContent = hostOf(item.url);
      sub.title = item.url;
      info.append(sub);
    }

    row.append(status, info);
    historyList.append(row);
  }
}

async function loadHistory() {
  const { apiBase, apiKey } = await getConfig();
  if (!apiKey) { historySection.hidden = true; return; }
  historySection.hidden = false;
  try {
    const response = await fetch(new URL('/api/extension/submissions', apiBase), { headers: { 'x-api-key': apiKey } });
    if (!response.ok) throw new Error();
    const data = await response.json();
    renderHistory(Array.isArray(data.items) ? data.items : []);
  } catch {
    historyList.replaceChildren();
    const failed = document.createElement('p');
    failed.className = 'history-empty';
    failed.textContent = 'Não foi possível carregar os envios recentes.';
    historyList.append(failed);
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

(async () => {
  const tab = await activeTab();
  if (tab?.url) { titleEl.textContent = tab.title || tab.url; urlEl.textContent = tab.url; }
  if (!tab?.url || !/^https?:/.test(tab.url)) {
    sendButton.disabled = true;
    setStatus('Abra uma página de produto em um site para enviar.', 'error');
  }
  loadHistory();
})();

document.getElementById('options-link').addEventListener('click', (event) => {
  event.preventDefault();
  // runtime.openOptionsPage() não abre nada no Firefox for Android (bug aberto desde 2017, nunca corrigido —
  // bugzilla.mozilla.org/show_bug.cgi?id=1364945); abrir como aba comum funciona em qualquer navegador/plataforma.
  // No Android o popup é uma sobreposição em tela cheia (não um menu que fecha sozinho ao clicar fora como no
  // desktop) — sem fechar explicitamente, a aba nova fica escondida atrás do próprio popup.
  chrome.tabs.create({ url: chrome.runtime.getURL('src/options.html') });
  window.close();
});

document.getElementById('history-refresh').addEventListener('click', () => loadHistory());

let lastApiBase = '';

sendButton.addEventListener('click', async () => {
  sendButton.disabled = true;
  try {
    const { apiBase, apiKey } = await getConfig();
    if (!apiKey) { setStatus('Configure a chave da extensão em Opções antes de enviar.', 'error'); return; }
    lastApiBase = apiBase;
    setStatus('Capturando a página…');
    const tab = await activeTab();
    if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) throw new Error('Abra uma página de produto antes de enviar.');
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: captureFn });
    const captured = injection?.result || { html: '', opengraph: {}, title: tab.title || '' };
    let screenshot = null;
    setStatus('Tirando o print da página (rolando se for preciso)…');
    try {
      const capture = await chrome.runtime.sendMessage({ type: 'capture-full-page', tabId: tab.id, windowId: tab.windowId });
      if (capture?.dataUrl) screenshot = capture.dataUrl;
    } catch { /* o print é só um complemento; segue sem ele */ }
    // A imagem é buscada aqui (navegador de verdade do usuário) porque alguns CDNs (ex.: Magalu, com antibot) barram
    // o fetch de servidor que o Manager faria depois; sem ela embutida, o Manager ainda tenta pela mesma URL (Amazon,
    // JSON-LD ou og:image). Mesma prioridade do Worker (offer-pipeline.ts::processOne): #landingImage da Amazon (que
    // não tem og:image nem JSON-LD confiável) > JSON-LD schema.org/Product (várias lojas, ex.: Natura, têm um
    // og:image genérico da marca — o logo, não o produto) > carrossel principal da AliExpress (og:image lá também é
    // genérico, igual Natura, mas sem JSON-LD) > og:image. Mostrar essa prioridade já na prévia evita enviar uma
    // foto diferente da que o Manager de fato vai usar pra publicar.
    let productImage = null;
    const ogImage = captured.opengraph['og:image'];
    const imageUrl = captured.amazonImage || captured.jsonLdImage || captured.aliexpressImage || (ogImage && /^https?:\/\//i.test(ogImage) ? ogImage : '');
    if (imageUrl) {
      setStatus('Buscando a imagem do produto…');
      try {
        const result = await chrome.runtime.sendMessage({ type: 'fetch-product-image', url: imageUrl });
        if (result?.dataUrl) productImage = result.dataUrl;
      } catch { /* segue sem a imagem embutida */ }
    }
    // O link de afiliado vem da API da própria barra de afiliados (ver startMercadoLivreApiLink). Sem ele a oferta
    // não pode ser enviada: publicar com a URL crua perde a comissão, então aqui é passo obrigatório.
    let affiliateLink = null;
    const ehMercadoLivre = isMercadoLivreHost(new URL(tab.url).hostname);
    if (ehMercadoLivre) {
      setStatus('Gerando o link de afiliado do Mercado Livre…');
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: clearMercadoLivreApiLink }).catch(() => {});
      // world 'MAIN' faz o fetch rodar como o do próprio site (ver startMercadoLivreApiLink); versões de Firefox
      // que não suportam esse parâmetro rejeitam a chamada, e aí vale a injeção normal, no mundo isolado.
      const iniciar = { target: { tabId: tab.id }, func: startMercadoLivreApiLink };
      await chrome.scripting.executeScript({ ...iniciar, world: 'MAIN' })
        .catch(() => chrome.scripting.executeScript(iniciar));
      const deadline = Date.now() + AFFILIATE_TIMEOUT_MS;
      let estado = '';
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 200));
        const [lido] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readMercadoLivreApiLink });
        estado = lido?.result || '';
        if (estado.startsWith('ok:') || estado.startsWith('erro:')) break;
      }
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: clearMercadoLivreApiLink }).catch(() => {});
      if (estado.startsWith('ok:')) affiliateLink = estado.slice(3);
      if (!affiliateLink) {
        const motivo = estado.startsWith('erro:') ? estado.slice(5) : 'a API não respondeu a tempo';
        throw new Error(`Não consegui gerar o link de afiliado do Mercado Livre (${motivo}). Oferta não enviada — confira se você está logado como afiliado nesta aba.`);
      }
    }
    // Prévia do que está indo: aparece já com o que foi lido e fica na tela durante o envio, que começa na
    // sequência (sem passo de confirmação — ler e enviar são a mesma ação).
    const title = captured.title || tab.title || '';
    previewTitle.textContent = title;
    const previewSrc = productImage || imageUrl;
    if (previewSrc) { previewImage.src = previewSrc; previewImage.hidden = false; previewImageEmpty.hidden = true; }
    else { previewImage.hidden = true; previewImageEmpty.hidden = false; }
    if (ehMercadoLivre) {
      // Chegou aqui com link: sem ele o envio já teria parado acima.
      previewAffiliate.hidden = false;
      previewAffiliate.textContent = `Link de afiliado (Mercado Livre): ${affiliateLink}`;
      previewAffiliate.className = 'ok';
    } else {
      previewAffiliate.hidden = true;
    }
    previewSection.hidden = false;

    setStatus('Enviando para o Manager…');
    const response = await fetch(new URL('/api/extension/capture', lastApiBase), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ url: tab.url, title, html: captured.html, screenshot, productImage, affiliateUrl: affiliateLink, opengraph: captured.opengraph }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Falha ao enviar (HTTP ${response.status}).`);
    setStatus((data.status === 'duplicate' ? 'Este produto já estava na fila de processamento.' : 'Oferta enviada! Acompanhe em Fontes → Extensão Navegador no Manager.') + (Number.isSafeInteger(data.id) ? ` Envio #${data.id}` : ''), 'ok');
    loadHistory();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Não foi possível enviar a oferta.', 'error');
  } finally {
    sendButton.disabled = false;
  }
});
