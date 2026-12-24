// Configuração compartilhada entre popup.js e options.js: endpoint e chave da extensão.
export const DEFAULT_API_BASE = 'https://manager.descontobom.com';
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function getConfig() {
  const { apiBase, apiKey } = await chrome.storage.sync.get(['apiBase', 'apiKey']);
  return { apiBase: apiBase || DEFAULT_API_BASE, apiKey: apiKey || '' };
}

export async function setConfig(config) {
  await chrome.storage.sync.set(config);
}
