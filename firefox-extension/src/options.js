import { DEFAULT_API_BASE, UUID_PATTERN, getConfig, setConfig } from './shared.js';

const form = document.getElementById('form');
const apiKeyInput = document.getElementById('apiKey');
const apiBaseInput = document.getElementById('apiBase');
const statusEl = document.getElementById('status');

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = kind || '';
}

(async () => {
  const { apiBase, apiKey } = await getConfig();
  apiKeyInput.value = apiKey;
  apiBaseInput.value = apiBase === DEFAULT_API_BASE ? '' : apiBase;
  apiBaseInput.placeholder = DEFAULT_API_BASE;
})();

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const apiKey = apiKeyInput.value.trim().toLowerCase();
  const apiBaseRaw = apiBaseInput.value.trim();
  if (!UUID_PATTERN.test(apiKey)) { setStatus('Cole a chave UUID gerada no Manager.', 'error'); return; }
  let apiBase = DEFAULT_API_BASE;
  if (apiBaseRaw) {
    try { apiBase = new URL(apiBaseRaw).origin; } catch { setStatus('Endereço do Manager inválido.', 'error'); return; }
  }
  await setConfig({ apiKey, apiBase });
  setStatus('Configuração salva.', 'ok');
});
