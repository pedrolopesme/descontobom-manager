// Configuração compartilhada entre popup.js e options.js: endpoint e chave da extensão.
export const DEFAULT_API_BASE = 'https://manager.descontobom.com';
// Mesmo formato aceito no Manager (extension-source.ts::keyPattern): alfanumérico + hífen/underscore, 6 a 100
// caracteres — cobre tanto as chaves geradas automaticamente (formato UUID) quanto chaves personalizadas.
export const KEY_PATTERN = /^[A-Za-z0-9_-]{6,100}$/;

export async function getConfig() {
  const { apiBase, apiKey } = await chrome.storage.sync.get(['apiBase', 'apiKey']);
  return { apiBase: apiBase || DEFAULT_API_BASE, apiKey: apiKey || '' };
}

export async function setConfig(config) {
  await chrome.storage.sync.set(config);
}
