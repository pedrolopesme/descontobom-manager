import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMedia, keyFromUrl, mediaKey, parseIdentity, sniff } from '../src/category-media.ts';

const png = (w, h, extra = 0) => {
  const b = new Uint8Array(33 + extra);
  b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
  return b;
};
const webpLossless = (w, h) => {
  const b = new Uint8Array(40);
  b.set([...'RIFF'].map(c => c.charCodeAt(0))); b.set([...'WEBP'].map(c => c.charCodeAt(0)), 8); b.set([...'VP8L'].map(c => c.charCodeAt(0)), 12);
  b[20] = 0x2f;
  const bits = (w - 1) | ((h - 1) << 14);
  b[21] = bits & 255; b[22] = (bits >> 8) & 255; b[23] = (bits >> 16) & 255; b[24] = (bits >>> 24) & 255;
  return b;
};
const jpeg = (w, h) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0, 0]);
const svg = (body = '', size = '0 0 256 256') => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${size}">${body}</svg>`);

test('reconhece PNG, WebP, JPEG e SVG pelo conteúdo, com dimensões', () => {
  assert.deepEqual(sniff(png(300, 300)), { type: 'image/png', ext: 'png', width: 300, height: 300 });
  assert.deepEqual(sniff(webpLossless(512, 512)), { type: 'image/webp', ext: 'webp', width: 512, height: 512 });
  assert.deepEqual(sniff(jpeg(1200, 540)), { type: 'image/jpeg', ext: 'jpg', width: 1200, height: 540 });
  assert.deepEqual(sniff(svg()), { type: 'image/svg+xml', ext: 'svg', width: 256, height: 256 });
  assert.equal(sniff(new TextEncoder().encode('MZ qualquer coisa que nao e imagem 0123456789')), null);
});

test('ícone: tipo, tamanho mínimo, formato quadrado e peso', () => {
  assert.equal(checkMedia('icon', png(256, 256)).ok, true);
  assert.match(checkMedia('icon', png(128, 128)).error, /256 px/);
  assert.match(checkMedia('icon', png(512, 300)).error, /quadrado/);
  assert.match(checkMedia('icon', jpeg(512, 512)).error, /PNG, WebP ou SVG/);
  assert.match(checkMedia('icon', png(512, 512, 301 * 1024)).error, /300 KB/);
});

test('capa: só JPG ou WebP largo o bastante', () => {
  assert.equal(checkMedia('cover', jpeg(1200, 540)).ok, true);
  assert.match(checkMedia('cover', jpeg(800, 400)).error, /1000 px/);
  assert.match(checkMedia('cover', png(1200, 540)).error, /JPG ou WebP/);
});

test('SVG com script, evento ou link externo é recusado', () => {
  assert.equal(sniff(svg('<script>alert(1)</script>')), null);
  assert.equal(sniff(svg('<rect onload="x()"/>')), null);
  assert.equal(sniff(svg('<image href="https://evil.example/a.png"/>')), null);
  assert.equal(sniff(svg('<foreignObject/>')), null);
  assert.ok(sniff(svg('<rect width="10" height="10"/>')));
});

test('nome do arquivo leva o hash do conteúdo e o caminho volta para a chave', async () => {
  const a = await mediaKey('automotivo', 'icon', png(256, 256), 'png');
  const b = await mediaKey('automotivo', 'icon', png(300, 300), 'png');
  assert.match(a, /^automotivo-icon-[0-9a-f]{10}\.png$/);
  assert.notEqual(a, b);
  assert.equal(keyFromUrl('/midia/categorias/' + a), a);
  assert.equal(keyFromUrl('https://outro.site/x.png'), null);
});

test('identidade: cor em #RRGGBB, selo curto e frase até 80 caracteres', () => {
  const form = (o) => Object.assign(new FormData(), {}) && Object.entries(o).reduce((f, [k, v]) => (f.set(k, v), f), new FormData());
  assert.deepEqual(parseIdentity(form({ color: '#dc2626', emoji: '🚗', tagline: ' Para o carro ' })), { ok: true, color: '#DC2626', emoji: '🚗', tagline: 'Para o carro' });
  assert.deepEqual(parseIdentity(form({})), { ok: true, color: null, emoji: null, tagline: null });
  assert.equal(parseIdentity(form({ color: 'vermelho' })).ok, false);
  assert.equal(parseIdentity(form({ tagline: 'x'.repeat(81) })).ok, false);
  assert.equal(parseIdentity(form({ emoji: '🚗🚕🚙' })).ok, false);
});
