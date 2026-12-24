import { getConfig } from './shared.js';

const statusEl = document.getElementById('status');
const sendButton = document.getElementById('send');
const titleEl = document.getElementById('page-title');
const urlEl = document.getElementById('page-url');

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
    const value = meta.getAttribute('content');
    if (key && value && !(key in opengraph)) opengraph[key] = value.slice(0, 2000);
  }
  return { html, opengraph, title: document.title || '' };
}

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = kind || '';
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
})();

document.getElementById('options-link').addEventListener('click', (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
});

sendButton.addEventListener('click', async () => {
  sendButton.disabled = true;
  try {
    const { apiBase, apiKey } = await getConfig();
    if (!apiKey) { setStatus('Configure a chave da extensão em Opções antes de enviar.', 'error'); return; }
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
    setStatus('Enviando para o Manager…');
    const response = await fetch(new URL('/api/extension/capture', apiBase), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
      body: JSON.stringify({ url: tab.url, title: captured.title, html: captured.html, screenshot, opengraph: captured.opengraph }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Falha ao enviar (HTTP ${response.status}).`);
    setStatus(data.status === 'duplicate' ? 'Este produto já estava na fila de processamento.' : 'Oferta enviada! Acompanhe em Fontes → Extensão do Chrome no Manager.', 'ok');
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Não foi possível enviar a oferta.', 'error');
  } finally {
    sendButton.disabled = false;
  }
});
