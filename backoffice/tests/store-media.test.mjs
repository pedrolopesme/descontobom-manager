import test from 'node:test';
import assert from 'node:assert/strict';
import { checkStoreMedia, fileSlug, sameDomain, parseStoreIdentity, storeKeyFromUrl, storeMediaKey, storeMediaUrl } from '../src/store-media.ts';

const png = (w, h) => { const b = new Uint8Array(33); b.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]); new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h); return b; };
const jpeg = (w, h) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0, 0]);
const svg = (body = '', size = '0 0 256 256') => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${size}">${body}</svg>`);
const form = (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };

test('ícone: quadrado, mínimo 256 px, PNG/WebP/SVG', () => {
  assert.equal(checkStoreMedia('icon', png(512, 512)).ok, true);
  assert.equal(checkStoreMedia('icon', svg()).ok, true);
  assert.match(checkStoreMedia('icon', png(128, 128)).error, /256 px/);
  assert.match(checkStoreMedia('icon', png(600, 300)).error, /quadrado/);
  assert.match(checkStoreMedia('icon', jpeg(512, 512)).error, /PNG, WebP ou SVG/);
});

test('logo: horizontal liberado, largura mínima 240 px, sem SVG perigoso', () => {
  assert.equal(checkStoreMedia('logo', png(600, 160)).ok, true);
  assert.match(checkStoreMedia('logo', png(200, 60)).error, /240 px/);
  assert.equal(checkStoreMedia('logo', svg('<script>alert(1)</script>', '0 0 600 160')).ok, false);
  assert.equal(checkStoreMedia('logo', svg('<image href="https://x.com/a.png"/>', '0 0 600 160')).ok, false);
});

test('banner: JPG/WebP, largura mínima 1000 px e proporção horizontal', () => {
  assert.equal(checkStoreMedia('banner', jpeg(1200, 400)).ok, true);
  assert.match(checkStoreMedia('banner', jpeg(800, 300)).error, /1000 px/);
  assert.match(checkStoreMedia('banner', jpeg(1200, 900)).error, /horizontal/);
  assert.match(checkStoreMedia('banner', png(1200, 400)).error, /JPG ou WebP/);
  const heavy = new Uint8Array(600 * 1024); heavy.set(jpeg(1200, 400));
  assert.match(checkStoreMedia('banner', heavy).error, /500 KB/);
});

test('chave no R2 fica em lojas/, leva hash e volta para a URL pública', async () => {
  const key = await storeMediaKey(fileSlug('Magazine Luiza'), 'banner', jpeg(1200, 400), 'jpg');
  assert.match(key, /^lojas\/magazine-luiza-banner-[0-9a-f]{10}\.jpg$/);
  const url = storeMediaUrl(key);
  assert.match(url, /^\/midia\/lojas\/magazine-luiza-banner-[0-9a-f]{10}\.jpg$/);
  assert.equal(storeKeyFromUrl(url), key);
  assert.equal(storeKeyFromUrl('https://firebasestorage.googleapis.com/x.png'), null);
  assert.equal(fileSlug('C&A'), 'ca');
  assert.equal(fileSlug('Lojas Renner S.A.'), 'lojas-renner-sa');
});

test('identidade: cor, frase, sobre, categoria e destaque', () => {
  const ok = parseStoreIdentity(form({ color: '#ff9900', tagline: ' Achados ', about: 'Texto\r\nnovo', category_id: '3', featured_rank: '2' }));
  assert.deepEqual(ok, { ok: true, value: { color: '#FF9900', tagline: 'Achados', about: 'Texto\nnovo', categoryId: 3, featuredRank: 2 } });
  assert.deepEqual(parseStoreIdentity(form({})), { ok: true, value: { color: null, tagline: null, about: null, categoryId: null, featuredRank: null } });
  assert.equal(parseStoreIdentity(form({ color: 'laranja' })).ok, false);
  assert.equal(parseStoreIdentity(form({ tagline: 'x'.repeat(81) })).ok, false);
  assert.equal(parseStoreIdentity(form({ about: 'x'.repeat(1501) })).ok, false);
  assert.equal(parseStoreIdentity(form({ featured_rank: '7' })).ok, false);
  assert.equal(parseStoreIdentity(form({ category_id: '1 OR 1=1' })).ok, false);
});

test('domínio do cadastro das Spiders casa com o do catálogo do site', () => {
  assert.equal(sameDomain('amazon.com.br', 'www.amazon.com.br'), true);
  assert.equal(sameDomain('https://www.Shopee.com.br/', 'shopee.com.br'), true);
  assert.equal(sameDomain('mercadolivre.com', 'mercadolivre.com.br'), false);
  assert.equal(sameDomain('', ''), false);
});
