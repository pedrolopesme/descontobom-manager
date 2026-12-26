// Service worker: tira o print da página inteira (rolando quando ela não cabe na tela e colando os pedaços),
// já que chrome.tabs.captureVisibleTab só enxerga o que está visível na janela. Fica aqui (e não no popup) porque
// a captura rola por vários segundos em páginas longas e o popup é fechado se o usuário clicar fora dele.
const MAX_SEGMENTS = 20; // teto de segurança para páginas com rolagem infinita
const SETTLE_MS = 900; // espera o repintar/lazy-load e respeita o limite de ~2 capturas por segundo do captureVisibleTab
const MAX_DATA_URL_LENGTH = 7_500_000; // margem abaixo do limite do Manager (8_000_000 base64)

function measurePage() {
  const body = document.body;
  const scrollHeight = Math.max(document.documentElement.scrollHeight, body ? body.scrollHeight : 0);
  return {
    scrollHeight,
    viewportHeight: window.innerHeight,
    originalScrollY: window.scrollY,
  };
}

/** window.scrollTo não "pega" em todo site (ex.: KaBuM, Centauro observados em produção, extensão no Firefox for
 * Android — a rolagem de verdade é de um container interno, não do document) — rola os dois contextos possíveis e
 * devolve a posição que de fato ficou, pra quem chamou saber se a rolagem funcionou. */
function scrollToY(y) {
  window.scrollTo(0, y);
  const el = document.scrollingElement || document.documentElement;
  if (el) el.scrollTop = y;
  return window.scrollY || (el ? el.scrollTop : 0);
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** chrome.tabs.captureVisibleTab aceita no máximo ~2 chamadas por segundo; tenta de novo com espera maior se estourar a cota. */
async function captureVisibleTabWithRetry(windowId, attempts = 4) {
  let lastError;
  for (let i = 0; i < attempts; i++) {
    try {
      return await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    } catch (error) {
      lastError = error;
      await wait(700 + i * 400);
    }
  }
  throw lastError;
}

async function captureSegments(tabId, windowId, viewportHeight, scrollHeight) {
  const segments = [];
  let y = 0;
  let count = 0;
  let lastDataUrl = null;
  while (y < scrollHeight && count < MAX_SEGMENTS) {
    const [{ result: achievedY } = {}] = await chrome.scripting.executeScript({ target: { tabId }, func: scrollToY, args: [y] });
    await wait(SETTLE_MS);
    let dataUrl;
    try {
      dataUrl = await captureVisibleTabWithRetry(windowId);
    } catch {
      break; // não deu para capturar este trecho mesmo com novas tentativas; usa o que já foi capturado até aqui
    }
    // A rolagem não pegou (achievedY ficou longe do pedido) ou o print saiu idêntico ao anterior (mesma posição
    // visual, mesmo com achievedY correto): continuar só geraria pedaços duplicados — para aqui e usa o que já tem.
    if (y > 0 && (Math.abs((achievedY ?? 0) - y) > viewportHeight / 2 || dataUrl === lastDataUrl)) break;
    lastDataUrl = dataUrl;
    segments.push({ y, dataUrl });
    if (y + viewportHeight >= scrollHeight) break;
    y += viewportHeight;
    count += 1;
  }
  return segments;
}

/** Cola os pedaços num canvas só, na resolução real capturada (pode ter DPI maior que a CSS). */
async function stitch(segments, viewportHeightCss, totalHeightCss) {
  const bitmaps = await Promise.all(segments.map((segment) => fetch(segment.dataUrl).then((r) => r.blob()).then(createImageBitmap)));
  const pixelScale = bitmaps[0].height / viewportHeightCss;
  const canvas = new OffscreenCanvas(bitmaps[0].width, Math.max(1, Math.round(totalHeightCss * pixelScale)));
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < segments.length; i++) {
    const bitmap = bitmaps[i];
    const destY = Math.round(segments[i].y * pixelScale);
    const drawHeight = Math.min(bitmap.height, canvas.height - destY);
    if (drawHeight <= 0) continue;
    ctx.drawImage(bitmap, 0, 0, bitmap.width, drawHeight, 0, destY, bitmap.width, drawHeight);
  }
  return canvas;
}

function bufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function canvasToDataUrl(canvas) {
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const buffer = await blob.arrayBuffer();
  return 'data:image/png;base64,' + bufferToBase64(buffer);
}

async function downscale(canvas, factor) {
  const width = Math.max(1, Math.round(canvas.width * factor));
  const height = Math.max(1, Math.round(canvas.height * factor));
  const smaller = new OffscreenCanvas(width, height);
  smaller.getContext('2d').drawImage(canvas, 0, 0, width, height);
  return smaller;
}

/** Tira o print da página inteira da aba e devolve um data URL PNG dentro do limite de envio (ou null se não coube). */
async function captureFullPage(tabId, windowId) {
  const [{ result: metrics }] = await chrome.scripting.executeScript({ target: { tabId }, func: measurePage });
  const { scrollHeight, viewportHeight, originalScrollY } = metrics;
  const totalHeightCss = Math.min(scrollHeight, viewportHeight * MAX_SEGMENTS);
  let segments;
  try {
    segments = await captureSegments(tabId, windowId, viewportHeight, totalHeightCss);
  } finally {
    await chrome.scripting.executeScript({ target: { tabId }, func: scrollToY, args: [originalScrollY] }).catch(() => {});
  }
  if (!segments.length) return null;
  let canvas = await stitch(segments, viewportHeight, totalHeightCss);
  let dataUrl = await canvasToDataUrl(canvas);
  let attempts = 0;
  while (dataUrl.length > MAX_DATA_URL_LENGTH && attempts < 4) {
    canvas = await downscale(canvas, 0.75);
    dataUrl = await canvasToDataUrl(canvas);
    attempts += 1;
  }
  return dataUrl.length > MAX_DATA_URL_LENGTH ? null : dataUrl;
}

// ---- imagem do produto: alguns CDNs (ex.: Magalu, com Akamai Bot Manager) barram fetch de servidor, mas aceitam o
// navegador de verdade do usuário. Abre a URL da imagem como página própria (mesma origem = sem CORS), injeta um
// fetch(location.href) ali dentro e fecha a aba — mesma ideia do WebView da Spider (Android), só que num navegador
// de verdade em vez de escondido dentro do app.
const IMAGE_FETCH_TIMEOUT_MS = 12_000;
const MAX_IMAGE_DATA_URL_LENGTH = 6_000_000; // folga abaixo do limite de envio do Manager

function fetchSelfAsDataUrl() {
  return fetch(location.href)
    .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
    .then((blob) => {
      if (!blob.type.startsWith('image/')) throw new Error('não é imagem: ' + blob.type);
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    });
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(listener); reject(new Error('tempo esgotado carregando a imagem')); }, timeoutMs);
    function listener(id, info) {
      if (id === tabId && info.status === 'complete') { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(listener); resolve(); }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

/** Devolve a imagem como data URL, ou null se não conseguir (URL inválida, CDN indisponível, imagem grande demais). */
async function fetchProductImage(imageUrl) {
  let tab;
  try {
    tab = await chrome.tabs.create({ url: imageUrl, active: false });
    if (!tab?.id) return null;
    await waitForTabComplete(tab.id, IMAGE_FETCH_TIMEOUT_MS);
    const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fetchSelfAsDataUrl });
    if (typeof result !== 'string' || !result.startsWith('data:image/') || result.length > MAX_IMAGE_DATA_URL_LENGTH) return null;
    return result;
  } catch {
    return null;
  } finally {
    if (tab?.id) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'capture-full-page') return undefined;
  captureFullPage(message.tabId, message.windowId)
    .then((dataUrl) => sendResponse({ dataUrl }))
    .catch((error) => sendResponse({ error: error instanceof Error ? error.message : 'Falha ao tirar o print da página.' }));
  return true; // mantém o canal aberto até sendResponse (captura é assíncrona)
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'fetch-product-image') return undefined;
  fetchProductImage(message.url).then((dataUrl) => sendResponse({ dataUrl }));
  return true;
});
