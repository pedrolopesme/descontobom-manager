// Service worker: tira o print da página inteira (rolando quando ela não cabe na tela e colando os pedaços),
// já que chrome.tabs.captureVisibleTab só enxerga o que está visível na janela. Fica aqui (e não no popup) porque
// a captura rola por vários segundos em páginas longas e o popup é fechado se o usuário clicar fora dele.
const MAX_SEGMENTS = 20; // teto de segurança para páginas com rolagem infinita
const SETTLE_MS = 900; // espera entre capturas (repintar/lazy-load) e respeita o limite de ~2 capturas por segundo do captureVisibleTab
const STABLE_FRAME_ATTEMPTS = 4; // teto de capturas repetidas por trecho esperando o conteúdo parar de mudar
const SEGMENT_OVERLAP = 0.9; // rola 90% de uma tela por vez: os pedaços se sobrepõem e nada cai no vão entre eles
const MAX_DATA_URL_LENGTH = 7_500_000; // margem abaixo do limite do Manager (8_000_000 base64)

/** Nenhuma medida da página diz quanto o captureVisibleTab realmente captura. Medido no Firefox for Android (tablet,
 * KaBuM): a página é exibida reduzida (visualViewport.scale 0,61 — viewport de layout de 893x1210 CSS px cabendo
 * numa tela de 547 CSS px), mas a captura ignora esse zoom e pega 1:1 só o canto superior esquerdo, 547x851 CSS px.
 * Rolar de innerHeight (1210) em innerHeight deixava 359px sem captura nenhuma a cada pedaço, e era aí que o preço
 * caía. Por isso daqui sai só o devicePixelRatio: a altura capturada de verdade vem da altura do primeiro print
 * dividida por ele, que é a única fonte que não depende de o navegador concordar com o próprio zoom. */
function measurePage() {
  const body = document.body;
  const root = document.documentElement;
  const scrollHeight = Math.max(root.scrollHeight, body ? body.scrollHeight : 0);
  return {
    scrollHeight,
    // Largura do conteúdo, não da janela: páginas de layout largo (Amazon em "Site para computador") transbordam
    // o clientWidth, e escalar só por ele deixaria a coluna da direita (justo a da compra) fora do print.
    layoutWidth: Math.max(root.clientWidth, root.scrollWidth, body ? body.scrollWidth : 0),
    devicePixelRatio: window.devicePixelRatio || 1,
    originalScrollY: window.scrollY,
  };
}

/** A captura também não acompanha o zoom na horizontal: com a aba em "Site para computador" o layout da KaBuM fica
 * com 893 CSS px numa tela de 547, e o print traz só os 547 da esquerda — o resto da página fica de fora.
 * Encolhe a página com transform:scale, que redesenha menor sem refluir (o `zoom` do CSS reflui: o conteúdo volta
 * a ocupar a largura toda e o corte continua). O documento precisa encolher junto, senão sobra área rolável vazia
 * embaixo. Devolve a nova altura rolável. */
function shrinkToCapture(factor) {
  const body = document.body;
  const height = body.getBoundingClientRect().height;
  body.setAttribute('data-descontobom-transform', body.style.transform);
  body.setAttribute('data-descontobom-origem', body.style.transformOrigin);
  document.documentElement.setAttribute('data-descontobom-altura', document.documentElement.style.height);
  body.style.transformOrigin = '0 0';
  body.style.transform = 'scale(' + factor + ')';
  const shrunk = Math.ceil(height * factor);
  document.documentElement.style.height = shrunk + 'px';
  return Math.max(document.documentElement.scrollHeight, shrunk);
}

function restoreShrink() {
  const body = document.body, root = document.documentElement;
  if (!body.hasAttribute('data-descontobom-transform')) return;
  body.style.transform = body.getAttribute('data-descontobom-transform');
  body.style.transformOrigin = body.getAttribute('data-descontobom-origem');
  root.style.height = root.getAttribute('data-descontobom-altura');
  body.removeAttribute('data-descontobom-transform');
  body.removeAttribute('data-descontobom-origem');
  root.removeAttribute('data-descontobom-altura');
}

/** window.scrollTo(x,y) (forma de 2 argumentos) respeita o scroll-behavior:smooth do CSS da página quando ela
 * declara isso (ex.: KaBuM, <html data-scroll-behavior="smooth">) — ao ler a posição de volta logo em seguida, a
 * animação ainda não tinha terminado, então parecia "travado em 0" quando na real só precisava de tempo. Força
 * behavior:'instant' (ignora o CSS da página) e também seta scrollTop direto (sempre instantâneo, cobre o caso de
 * sites cuja rolagem de verdade é de um container interno, não do document) — devolve a posição que de fato ficou.
 */
function scrollToY(y) {
  window.scrollTo({ top: y, left: 0, behavior: 'instant' });
  const el = document.scrollingElement || document.documentElement;
  if (el) el.scrollTop = y;
  return window.scrollY || (el ? el.scrollTop : 0);
}

/** Barra de topo fixa/sticky fica por cima do conteúdo em TODA parada da rolagem, então a faixa que ela cobre não
 * é capturada em posição nenhuma (KaBuM: header de 128px escondia o preço, que caía exatamente nessa sombra em
 * todos os pedaços). Some com ela durante a captura — visibility, e não display, pra não reposicionar nada.
 *
 * Cuidado com o critério, que tem duas exceções aprendidas na prática:
 * - não serve esconder todo sticky: na KaBuM a caixa de preço é sticky (coluna que acompanha a rolagem) e some
 *   justo o que a gente precisa ler. Só entram os sticky grudados no topo atravessando a tela, forma de cabeçalho.
 * - nem todo position:fixed é enfeite: na LG (layout de celular/tablet) o preço mora numa barra de compra fixa no
 *   rodapé, `info-sticky--bottom fixed` — escondê-la apagava o preço da página inteira. Barra que carrega preço
 *   fica. O limite de altura evita que um modal de tela cheia com preço dentro escape pela mesma regra. */
function hideStickyOverlays() {
  const precoNoTexto = /R\$\s*\d/; // dentro da função: ela é injetada na página e não enxerga o escopo do módulo
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = document.documentElement.clientHeight;
  let hidden = 0;
  for (const el of document.querySelectorAll('body *')) {
    const position = getComputedStyle(el).position;
    if (position !== 'fixed' && position !== 'sticky') continue;
    const rect = el.getBoundingClientRect();
    if (position === 'sticky' && !(rect.top <= 4 && rect.width >= viewportWidth * 0.9)) continue;
    if (rect.height <= viewportHeight * 0.4 && precoNoTexto.test(el.textContent || '')) continue;
    el.setAttribute('data-descontobom-oculto', el.style.visibility || '');
    el.style.visibility = 'hidden';
    hidden += 1;
  }
  return hidden;
}

/** Os dois preços da KaBuM saíam em branco no print enquanto tudo ao redor (parcelamento, botão de comprar)
 * aparecia: o container deles tem transition-opacity, e um elemento com transição/animação é promovido a uma
 * camada de composição própria no GPU — o captureVisibleTab do GeckoView (Firefox for Android) lê o buffer
 * principal e deixa essas camadas de fora. Desligar transições e animações tira o motivo da promoção, e de quebra
 * congela carrossel e contador, que são a outra fonte de pedaço capturado no meio da mudança. */
function freezeAnimations() {
  const style = document.createElement('style');
  style.id = 'descontobom-sem-animacao';
  style.textContent = '*,*::before,*::after{transition:none !important;animation:none !important}';
  document.documentElement.appendChild(style);
}

function unfreezeAnimations() {
  document.getElementById('descontobom-sem-animacao')?.remove();
}

/** Devolve os elementos escondidos por hideStickyOverlays ao estado em que estavam. */
function restoreStickyOverlays() {
  for (const el of document.querySelectorAll('[data-descontobom-oculto]')) {
    el.style.visibility = el.getAttribute('data-descontobom-oculto') || '';
    el.removeAttribute('data-descontobom-oculto');
  }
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

/** Conteúdo animado (preço com efeito de contagem, skeleton de carregamento) ainda pode estar mudando logo após
 * rolar — um delay fixo adivinha um tempo que não serve pra todo site (KaBuM: o preço real some do print porque o
 * componente de número animado não tinha terminado; Centauro: placeholders cinza no lugar do conteúdo lazy-load).
 * Em vez de adivinhar, tira o print repetidas vezes até duas seguidas darem exatamente igual (sinal de que parou
 * de mudar), com um teto de tentativas pra não travar em páginas com animação contínua (ex.: banner rotativo). */
async function captureStableFrame(windowId) {
  let previous = null;
  for (let i = 0; i < STABLE_FRAME_ATTEMPTS; i++) {
    const current = await captureVisibleTabWithRetry(windowId);
    if (current === previous) return current;
    previous = current;
    await wait(SETTLE_MS);
  }
  return previous; // não estabilizou dentro do teto de tentativas; usa o último print mesmo assim
}

/** Devolve os pedaços e a altura, em CSS px, que cada print cobre de verdade — medida no primeiro print, não numa
 * propriedade da página (ver measurePage: o navegador pode capturar bem menos do que diz exibir). */
async function captureSegments(tabId, windowId, devicePixelRatio, scrollHeight) {
  const segments = [];
  let capturedHeight = 0; // altura real de um print, em CSS px; só se sabe depois do primeiro
  let y = 0;
  let count = 0;
  let lastDataUrl = null;
  while (count < MAX_SEGMENTS) {
    const [{ result: achievedY } = {}] = await chrome.scripting.executeScript({ target: { tabId }, func: scrollToY, args: [y] });
    await wait(SETTLE_MS);
    let dataUrl;
    try {
      dataUrl = await captureStableFrame(windowId);
    } catch {
      break; // não deu para capturar este trecho mesmo com novas tentativas; usa o que já foi capturado até aqui
    }
    if (!capturedHeight) {
      const bitmap = await fetch(dataUrl).then((r) => r.blob()).then(createImageBitmap);
      capturedHeight = bitmap.height / devicePixelRatio;
      bitmap.close();
      if (!(capturedHeight > 0)) break;
    }
    // A rolagem não pegou (achievedY ficou longe do pedido) ou o print saiu idêntico ao anterior (mesma posição
    // visual, mesmo com achievedY correto): continuar só geraria pedaços duplicados — para aqui e usa o que já tem.
    if (y > 0 && (Math.abs((achievedY ?? 0) - y) > capturedHeight / 2 || dataUrl === lastDataUrl)) break;
    lastDataUrl = dataUrl;
    segments.push({ y, dataUrl });
    if (y + capturedHeight >= scrollHeight) break;
    // Avança um pouco menos do que o print cobre: os pedaços se sobrepõem e nada cai no vão entre eles.
    y += Math.max(1, Math.round(capturedHeight * SEGMENT_OVERLAP));
    count += 1;
  }
  return { segments, capturedHeight };
}

/** Cola os pedaços num canvas só, na resolução real capturada (pode ter DPI maior que a CSS). `pixelScale` é o
 * devicePixelRatio: a conversão entre a posição de rolagem (CSS px) e o pixel do print. */
async function stitch(segments, pixelScale) {
  const bitmaps = await Promise.all(segments.map((segment) => fetch(segment.dataUrl).then((r) => r.blob()).then(createImageBitmap)));
  // Altura do que foi capturado de verdade: a captura pode ter parado antes do fim da página (rolagem que não
  // avança, cota de prints estourada) e aí o resto do canvas ficaria como uma faixa branca no fim da imagem.
  const last = segments.length - 1;
  const height = Math.round(segments[last].y * pixelScale) + bitmaps[last].height;
  const canvas = new OffscreenCanvas(bitmaps[0].width, Math.max(1, height));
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
  const { layoutWidth, devicePixelRatio, originalScrollY } = metrics;
  let { scrollHeight } = metrics;
  let segments = [];
  await chrome.scripting.executeScript({ target: { tabId }, func: freezeAnimations }).catch(() => {});
  await chrome.scripting.executeScript({ target: { tabId }, func: hideStickyOverlays }).catch(() => {});
  try {
    // Print de sondagem só pra descobrir quanto da página cabe num print: nenhuma propriedade da página responde
    // isso (ver measurePage). Se couber menos que a largura do layout, encolhe a página até caber.
    const probe = await captureVisibleTabWithRetry(windowId).catch(() => null);
    if (probe) {
      const bitmap = await fetch(probe).then((r) => r.blob()).then(createImageBitmap);
      const capturedWidth = bitmap.width / devicePixelRatio;
      bitmap.close();
      if (capturedWidth > 0 && capturedWidth < layoutWidth * 0.98) {
        // Arredonda a escala pra baixo: no arredondamento pra cima a última coluna de pixels ficaria de fora.
        const factor = Math.floor((capturedWidth / layoutWidth) * 1000) / 1000;
        const [{ result: shrunkHeight } = {}] = await chrome.scripting.executeScript({ target: { tabId }, func: shrinkToCapture, args: [factor] });
        if (shrunkHeight > 0) scrollHeight = shrunkHeight;
        await wait(SETTLE_MS); // o refluxo da página inteira precisa assentar antes do primeiro print pra valer
      }
    }
    ({ segments } = await captureSegments(tabId, windowId, devicePixelRatio, scrollHeight));
  } finally {
    await chrome.scripting.executeScript({ target: { tabId }, func: restoreShrink }).catch(() => {});
    await chrome.scripting.executeScript({ target: { tabId }, func: restoreStickyOverlays }).catch(() => {});
    await chrome.scripting.executeScript({ target: { tabId }, func: unfreezeAnimations }).catch(() => {});
    await chrome.scripting.executeScript({ target: { tabId }, func: scrollToY, args: [originalScrollY] }).catch(() => {});
  }
  if (!segments.length) return null;
  let canvas = await stitch(segments, devicePixelRatio);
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
