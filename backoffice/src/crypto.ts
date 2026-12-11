// Mesmo formato usado em Configurações do app e Spiders: "iv.cifrado" em base64 (AES-GCM, chave de 32 bytes em base64).
const b64 = (a: Uint8Array) => btoa(String.fromCharCode(...a));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function key(secret: string, usage: ('encrypt' | 'decrypt')[]) {
  const raw = unb64(secret);
  if (raw.length !== 32) throw Error('Invalid settings encryption key');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, usage);
}
export async function encrypt(value: string, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(secret, ['encrypt']), new TextEncoder().encode(value));
  return b64(iv) + '.' + b64(new Uint8Array(out));
}
export async function decrypt(value: string, secret: string) {
  const [iv, data] = value.split('.');
  const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await key(secret, ['decrypt']), unb64(data));
  return new TextDecoder().decode(out);
}
