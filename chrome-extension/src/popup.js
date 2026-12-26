import { getConfig } from './shared.js';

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
const previewTitleInput = document.getElementById('preview-title');
const previewConfirm = document.getElementById('preview-confirm');
const previewCancel = document.getElementById('preview-cancel');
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

/** Roda na página (mundo isolado): o Mercado Livre não deixa montar o link de afiliado por código/API — só gerando
 * pelo componente "Compartilhar" da barra de afiliados (fixa no topo, visível só pra quem está logado como afiliado
 * nesse navegador). Clica no botão, espera o campo "Link do produto" preencher e fecha o popover. Devolve null se a
 * barra não existir (não está logado como afiliado: a oferta segue pra Spider processar, como hoje) ou se o campo
 * não preencher a tempo. Seletores por data-testid (estáveis, feitos pra automação), não por classe (gerada/hash).
 */
function extractMercadoLivreAffiliateLink() {
  const TIMEOUT_MS = 8000;
  const POLL_MS = 150;
  return new Promise((resolve) => {
    const button = document.querySelector('button[data-testid="generate_link_button"]');
    if (!button) { resolve(null); return; }
    button.click();
    const start = Date.now();
    const finish = (value) => {
      const closeButton = document.querySelector('[data-testid="popper"] button[aria-label="close"]');
      if (closeButton) closeButton.click();
      resolve(value);
    };
    const poll = () => {
      const field = document.querySelector('textarea[data-testid="text-field__label_link"]');
      const value = field && field.value ? field.value.trim() : '';
      if (value) { finish(value); return; }
      if (Date.now() - start > TIMEOUT_MS) { finish(null); return; }
      setTimeout(poll, POLL_MS);
    };
    poll();
  });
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

// Captura pendente de confirmação, guardada entre "Ler oferta" e "Confirmar e enviar".
let pendingCapture = null;
let lastApiBase = '';

function resetPreview() {
  pendingCapture = null;
  previewSection.hidden = true;
  sendButton.hidden = false;
  sendButton.disabled = false;
}

sendButton.addEventListener('click', async () => {
  sendButton.disabled = true;
  try {
    const { apiBase, apiKey } = await getConfig();
    if (!apiKey) { setStatus('Configure a chave da extensão em Opções antes de enviar.', 'error'); sendButton.disabled = false; return; }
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
    // O Mercado Livre não permite montar o link de afiliado por código/API — só gerando pelo componente
    // "Compartilhar" da barra de afiliados, visível na própria aba pra quem está logado como afiliado. Primeiro
    // passo (ainda não muda o que é enviado): só pega o link e mostra na prévia, pra validar se a extração funciona
    // antes de decidir se essa oferta passa a usar a fila própria em vez de ir pra Spider (extension-source.ts).
    let affiliateLink = null, affiliateAttempted = false;
    try {
      if (isMercadoLivreHost(new URL(tab.url).hostname)) {
        affiliateAttempted = true;
        setStatus('Gerando o link de afiliado do Mercado Livre…');
        const [linkInjection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractMercadoLivreAffiliateLink });
        affiliateLink = linkInjection?.result || null;
      }
    } catch { /* segue sem o link de afiliado */ }
    pendingCapture = { url: tab.url, captured, screenshot, productImage, affiliateLink };
    previewTitleInput.value = captured.title || tab.title || '';
    const previewSrc = productImage || imageUrl;
    if (previewSrc) { previewImage.src = previewSrc; previewImage.hidden = false; previewImageEmpty.hidden = true; }
    else { previewImage.hidden = true; previewImageEmpty.hidden = false; }
    if (affiliateAttempted) {
      previewAffiliate.hidden = false;
      previewAffiliate.textContent = affiliateLink ? `Link de afiliado (Mercado Livre): ${affiliateLink}` : 'Não consegui gerar o link de afiliado automaticamente; esta oferta ainda vai para a Spider processar.';
      previewAffiliate.className = affiliateLink ? 'ok' : 'warn';
    } else {
      previewAffiliate.hidden = true;
    }
    previewSection.hidden = false;
    sendButton.hidden = true;
    setStatus('Confira os dados antes de enviar.');
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Não foi possível capturar a página.', 'error');
    sendButton.disabled = false;
  }
});

previewCancel.addEventListener('click', () => { resetPreview(); setStatus(''); });

previewConfirm.addEventListener('click', async () => {
  if (!pendingCapture) return;
  const originalLabel = previewConfirm.textContent;
  previewConfirm.disabled = true;
  previewConfirm.textContent = 'Enviando…';
  previewCancel.disabled = true;
  try {
    const { apiKey } = await getConfig();
    if (!apiKey) { setStatus('Configure a chave da extensão em Opções antes de enviar.', 'error'); return; }
    setStatus('Enviando para o Manager…');
    const { url, captured, screenshot, productImage, affiliateLink } = pendingCapture;
    const response = await fetch(new URL('/api/extension/capture', lastApiBase), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ url, title: previewTitleInput.value.trim() || captured.title, html: captured.html, screenshot, productImage, affiliateUrl: affiliateLink, opengraph: captured.opengraph }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Falha ao enviar (HTTP ${response.status}).`);
    setStatus(data.status === 'duplicate' ? 'Este produto já estava na fila de processamento.' : 'Oferta enviada! Acompanhe em Fontes → Extensão Navegador no Manager.', 'ok');
    resetPreview();
    loadHistory();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Não foi possível enviar a oferta.', 'error');
  } finally {
    previewConfirm.disabled = false;
    previewConfirm.textContent = originalLabel;
    previewCancel.disabled = false;
  }
});
